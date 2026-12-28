package tests

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/database"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func waitForWebhook(t *testing.T, ready func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ready() {
		if time.Now().After(deadline) {
			t.Fatal("delivery failed to advance")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func drainHooks(t *testing.T, h *services.WebhookService) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := h.Drain(ctx); err != nil {
		t.Error(err)
	}
}

func hookSQL(t *testing.T, db *database.DB, q string, args ...any) {
	t.Helper()
	if _, err := db.Exec(q, args...); err != nil {
		t.Fatal(err)
	}
}

func hookCount(t *testing.T, db *database.DB, q string) int {
	t.Helper()
	var n int
	if err := db.QueryRow(q).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func openHookStore(t *testing.T, path string) (*database.DB, *services.WebhookService) {
	t.Helper()
	db, err := database.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	hooks := services.NewWebhookServiceWithKey(db, []byte("isolated-outbox-tests-only"))
	hooks.AllowReservedTargetsForTesting()
	return db, hooks
}

func TestWebhookRestartPreservesEnvelopeAndBudget(t *testing.T) {
	type request struct{ id, body, signature string }
	posts := make(chan request, 8)
	var calls atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		posts <- request{r.Header.Get("X-LinkUp-Delivery"), string(b), r.Header.Get("X-LinkUp-Signature")}
		if calls.Add(1) == 1 {
			w.Header().Set("Retry-After", "120")
			w.WriteHeader(429)
			return
		}
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	path := filepath.Join(t.TempDir(), "queue.db")
	db, h := openHookStore(t, path)
	wh, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.deleted"}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	link := &models.Link{ID: "l", Slug: "paper", CreatedBy: "owner", Title: "print reference", TargetURL: "https://example.test/private", PinHash: "never-write-pin"}
	h.Dispatch("link.deleted", link, "owner")
	waitForWebhook(t, func() bool {
		return hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE state='pending' AND status=429 AND attempts=1`) == 1
	})
	drainHooks(t, h)
	var id string
	var payload []byte
	var due, until, at int64
	if err = db.QueryRow("SELECT id,payload,next_at,expires_at,created_at FROM webhook_deliveries").Scan(&id, &payload, &due, &until, &at); err != nil {
		t.Fatal(err)
	}
	for _, unsafe := range []string{wh.Secret, receiver.URL, link.Title, link.TargetURL, link.PinHash, link.Slug} {
		if bytes.Contains(payload, []byte(unsafe)) {
			t.Fatal("plaintext persisted")
		}
	}
	if due < at+120 || until != at+86400 || id == "" {
		t.Fatal("invalid retry or expiry")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, h = openHookStore(t, path)
	if err := h.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}
	list, err := h.List("owner", false)
	if err != nil || len(list) != 1 || list[0].Pending != 1 || list[0].Delivery.ID != id || list[0].Delivery.NextAt != due || list[0].Secret != "" {
		t.Fatal("lost retry on restart")
	}
	for range 3 {
		h.Dispatch("link.deleted", link, "owner")
	}
	drainHooks(t, h)
	if calls.Load() != 1 || hookCount(t, db, "SELECT count(*) FROM webhook_deliveries") != 1 {
		t.Fatal("reposted before the retry time")
	}
	hookSQL(t, db, "UPDATE webhook_deliveries SET next_at=unixepoch()")
	db.Close()
	db, h = openHookStore(t, path)
	defer db.Close()
	defer drainHooks(t, h)
	link.Title = "a later edit"
	if err := h.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}
	waitForWebhook(t, func() bool {
		return hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE state='delivered' AND attempts=2 AND status=204 AND payload IS NULL`) == 1
	})
	first, retry := <-posts, <-posts
	if first != retry || id != first.id || !strings.Contains(first.body, "print reference") || strings.Contains(first.body, "never-write-pin") ||
		first.signature != "sha256="+computeTestHMAC([]byte(first.body), wh.Secret) {
		t.Fatal("retry envelope changed")
	}
	h.Dispatch("link.deleted", link, "owner")
	if hookCount(t, db, "SELECT count(*) FROM webhook_deliveries") != 1 || calls.Load() != 2 {
		t.Fatal("duplicate logical delivery")
	}
}

func TestWebhookSameDatabaseCommit(t *testing.T) {
	db, cache, _, done := setupTestDB(t)
	defer done()
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("uncommitted delivery reached the receiver")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	h.AllowReservedTargetsForTesting()
	defer drainHooks(t, h)
	l := services.NewLinkService(db, cache, h, "short.example")
	one := 1
	link, _, err := l.Create(models.CreateLinkRequest{URL: "https://store.example/final", CustomSlug: "final-one", MaxClicks: &one}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	// Abort exactly at queue insertion. No HTTP request or real address is used.
	if _, err = h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"*"}}, "owner"); err != nil {
		t.Fatal(err)
	}
	hookSQL(t, db, `CREATE TRIGGER fail_delivery BEFORE INSERT ON webhook_deliveries BEGIN SELECT RAISE(ABORT,'injected rollback');END`)
	if _, _, err = l.Create(models.CreateLinkRequest{URL: "https://store.example/other", CustomSlug: "other-one"}, "owner"); err == nil {
		t.Fatal("partial create")
	}
	if _, _, err = l.Open(t.Context(), "", link.Slug, nil, nil); err == nil {
		t.Fatal("partial final click")
	}
	if err = l.Delete(link.ID, "owner", false); err == nil {
		t.Fatal("partial delete")
	}
	data := "url,custom_slug\nhttps://store.example/csv-one,csv-one\nhttps://store.example/csv-two,csv-two\n"
	if _, err = services.NewCSVService(l).ImportCSV(strings.NewReader(data), "owner"); err == nil {
		t.Fatal("partial CSV commit")
	}
	if hookCount(t, db, "SELECT count(*) FROM links") != 1 || hookCount(t, db, "SELECT count(*) FROM link_daily_clicks") != 0 || hookCount(t, db, "SELECT count(*) FROM webhook_deliveries") != 0 {
		t.Fatal("transaction was split")
	}
	got, err := l.Resolve("", link.Slug)
	if err != nil || got.ClickCount != 0 || got.ID != link.ID {
		t.Fatal("invalid cache after rollback")
	}
}

func TestWebhookQueueRevocationAndOwnerIsolation(t *testing.T) {
	for _, op := range []string{"pause", "rotate", "compact", "events", "delete", "adopt", "return"} {
		t.Run(op, func(t *testing.T) {
			db, _, _, done := setupTestDB(t)
			defer done()
			var calls atomic.Int32
			receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				w.Header().Set("Retry-After", "90")
				w.WriteHeader(503)
			}))
			defer receiver.Close()
			h := services.NewWebhookService(db)
			defer drainHooks(t, h)
			h.AllowReservedTargetsForTesting()
			wh, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.created"}}, "owner")
			if err != nil {
				t.Fatal(err)
			}
			link := &models.Link{ID: "test-id", CreatedBy: "owner", Slug: "go"}
			h.Dispatch("link.created", link, "someone")
			var wg sync.WaitGroup
			for range 8 {
				wg.Go(func() { h.Dispatch("link.created", link, "owner") })
			}
			wg.Wait()
			waitForWebhook(t, func() bool { return hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE status=503") == 1 })
			if others, err := h.List("other", false); err != nil || len(others) != 0 {
				t.Fatal("foreign queue visible")
			}
			if h.Delete(wh.ID, "other", false) == nil {
				t.Fatal("foreign deletion allowed")
			}
			if _, err = h.Update(t.Context(), wh.ID, "other", models.UpdateWebhookRequest{Rotate: true}); err == nil {
				t.Fatal("foreign update allowed")
			}
			if hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE payload IS NOT NULL") != 1 {
				t.Fatal("deduplication or ownership check failed")
			}
			update := func(req models.UpdateWebhookRequest) {
				t.Helper()
				if _, err := h.Update(t.Context(), wh.ID, "owner", req); err != nil {
					t.Fatal(err)
				}
			}
			off, on := false, true
			switch op {
			case "pause":
				update(models.UpdateWebhookRequest{IsActive: &off})
				update(models.UpdateWebhookRequest{IsActive: &on})
			case "compact":
				update(models.UpdateWebhookRequest{Compact: &on})
				update(models.UpdateWebhookRequest{Compact: &off})
			case "rotate":
				update(models.UpdateWebhookRequest{Rotate: true})
			case "events":
				update(models.UpdateWebhookRequest{Events: &[]string{"link.deleted"}})
			case "delete":
				if err := h.Delete(wh.ID, "owner", false); err != nil {
					t.Fatal(err)
				}
			case "adopt":
				hookSQL(t, db, "UPDATE webhooks SET user_id='new-owner'")
			case "return":
				hookSQL(t, db, "UPDATE webhooks SET is_active=0")
				hookSQL(t, db, "UPDATE webhooks SET is_active=1")
			}
			if calls.Load() != 1 || hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE payload IS NOT NULL OR state!='cancelled'") != 0 {
				t.Fatal("stale body survived")
			}
			if (op == "delete" || op == "adopt") && hookCount(t, db, "SELECT count(*) FROM webhook_deliveries") != 0 {
				t.Fatal("previous owner retained")
			}
		})
	}
}

func TestWebhookWindowDeduplicatesAcrossPages(t *testing.T) {
	db, cache, _, done := setupTestDB(t)
	defer done()
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(204) }))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	defer drainHooks(t, h)
	h.AllowReservedTargetsForTesting()
	_, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.expired"}, Compact: true}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	l := services.NewLinkService(db, cache, h, "short.example")
	at := time.Now().Unix() + 60
	for i := range 258 {
		slug := fmt.Sprintf("expiry-%03d", i)
		if _, _, err := l.Create(models.CreateLinkRequest{URL: "https://store.example/" + slug, CustomSlug: slug, ExpiresAt: &at}, "owner"); err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := h.DispatchExpired(t.Context(), at-1, at); err != nil {
			t.Fatal(err)
		}
	}
	if hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE event='link.expired'`) != 258 {
		t.Fatal("overlap or page-boundary error")
	}
}
