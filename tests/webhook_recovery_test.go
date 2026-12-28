package tests

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func TestWebhookRetryAcknowledgementStorageOnly(t *testing.T) {
	db, _, _, done := setupTestDB(t)
	defer done()
	var calls atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	h.AllowReservedTargetsForTesting()
	defer drainHooks(t, h)
	wh, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.deleted", "link.created"}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	// FAIL preserves the test marker but prevents the actual acknowledgement.
	hookSQL(t, db, `CREATE TABLE transient_failure (observed INTEGER)`)
	hookSQL(t, db, `CREATE TRIGGER reject_first_ack BEFORE UPDATE OF state ON webhook_deliveries
 WHEN NEW.state='delivered' AND NOT EXISTS(SELECT 1 FROM transient_failure)
 BEGIN INSERT INTO transient_failure VALUES(1); SELECT RAISE(FAIL,'storage temporarily unavailable'); END`)
	l := &models.Link{ID: "created-01", CreatedBy: "owner"}
	h.Dispatch("link.created", l, "owner")
	waitForWebhook(t, func() bool { return hookCount(t, db, "SELECT count(*) FROM transient_failure") == 1 })
	// The worker must retain the successful receipt across a failed SQL write.
	if err = h.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}
	h.Dispatch("link.created", l, "owner")
	events := []string{"link.created", "link.deleted"}
	if _, err = h.Update(t.Context(), wh.ID, "owner", models.UpdateWebhookRequest{Events: &events}); err != nil {
		t.Fatal(err)
	}
	waitForWebhook(t, func() bool {
		return hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE state='delivered' AND attempts=1 AND status=204 AND payload IS NULL`) == 1
	})
	if calls.Load() != 1 {
		t.Fatal("storage failure repeated a successful POST")
	}
}

func TestWebhookOneInFlightPerReceiver(t *testing.T) {
	db, _, _, done := setupTestDB(t)
	defer done()
	slow := make(chan struct{})
	entered := make(chan struct{}, 1)
	var blocked, fast atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/slow" {
			if blocked.Add(1) == 1 {
				entered <- struct{}{}
			}
			select {
			case <-slow:
			case <-r.Context().Done():
			}
			w.WriteHeader(503)
			return
		}
		fast.Add(1)
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	h.AllowReservedTargetsForTesting()
	defer drainHooks(t, h)
	defer close(slow)
	var slowID string
	for _, path := range []string{"/slow", "/fast"} {
		wh, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL + path, Events: []string{"link.created"}, Compact: true}, "owner")
		if err != nil {
			t.Fatal(err)
		}
		if path == "/slow" {
			slowID = wh.ID
		}
	}
	var batch []*models.Link
	for i := range 12 {
		batch = append(batch, &models.Link{ID: fmt.Sprint(i), CreatedBy: "owner"})
	}
	h.DispatchLinks("link.created", batch, "owner")
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("no first request")
	}
	if err := h.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}
	waitForWebhook(t, func() bool { return fast.Load() == 12 })
	if blocked.Load() != 1 {
		t.Fatal("more than one active request at the same subscription")
	}
	for _, v := range []bool{false, true} {
		if _, err := h.Update(t.Context(), slowID, "owner", models.UpdateWebhookRequest{IsActive: &v}); err != nil {
			t.Fatal(err)
		}
	}
	waitForWebhook(t, func() bool {
		return hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE state='delivered'") == 12
	})
	if hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE state='cancelled' AND payload IS NULL AND next_at=0") != 12 || blocked.Load() != 1 {
		t.Fatal("pause failed to revoke the remaining queue")
	}
}

func TestWebhookCSVReplayAndUndo(t *testing.T) {
	db, cache, _, done := setupTestDB(t)
	defer done()
	var calls atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); w.WriteHeader(204) }))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	h.AllowReservedTargetsForTesting()
	defer drainHooks(t, h)
	if _, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.created", "link.deleted"}}, "owner"); err != nil {
		t.Fatal(err)
	}
	svc := services.NewCSVService(services.NewLinkService(db, cache, h, "short.example"))
	data := []byte("URL,Slug\nhttps://store.example/a,batch-a\nhttps://store.example/b,batch-b\n")
	opts := services.CSVOptions{}
	review, err := svc.PreviewCSV(t.Context(), data, "owner", opts)
	if err != nil || review.Ready != 2 {
		t.Fatalf("review unavailable: %v", err)
	}
	for range 2 {
		result, err := svc.ConfirmCSV(t.Context(), data, "owner", opts, review.Token, nil)
		if err != nil || result.TotalCreated != 2 {
			t.Fatalf("unexpected confirmation: %v", err)
		}
	}
	for range 2 {
		result, err := svc.UndoCSV(t.Context(), "owner", review.Token)
		if err != nil || result.Removed != 2 {
			t.Fatalf("unexpected undo: %v", err)
		}
	}
	waitForWebhook(t, func() bool {
		return hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE state='delivered'`) == 4
	})
	if calls.Load() != 4 || hookCount(t, db, "SELECT count(*) FROM links") != 0 ||
		hookCount(t, db, `SELECT count(*) FROM (SELECT event_key FROM webhook_deliveries GROUP BY event_key HAVING count(DISTINCT event)=2)`) != 2 {
		t.Fatal("replayed import emitted duplicates or lost an event")
	}
}

func TestWebhookRestartExpiryAndAttemptCeiling(t *testing.T) {
	db, _, _, done := setupTestDB(t)
	defer done()
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("unexpected redelivery"); w.WriteHeader(204) }))
	defer receiver.Close()
	h := services.NewWebhookService(db)
	h.AllowReservedTargetsForTesting()
	defer drainHooks(t, h)
	wh, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	second, err := h.Create(models.CreateWebhookRequest{URL: receiver.URL + "/second"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct {
		state                    string
		attempts, age, remaining int
		body                     any
	}{
		{"sending", 3, 2, 500, []byte("last")}, {"sending", 1, 3, -1, []byte("expired")}, {"pending", 1, 4, -2, []byte("expired")},
		{"delivered", 1, 86402, 1, nil}, {"cancelled", 1, 86401, 1, nil}, {"delivered", 2, 400, 0, nil},
	} {
		id := fmt.Sprintf("item-%d", row.age)
		target := wh.ID
		if row.state == "sending" && row.remaining < 0 {
			target = second.ID
		}
		hookSQL(t, db, `INSERT INTO webhook_deliveries
 (id,webhook_id,event,event_key,payload,state,attempts,created_at,updated_at,next_at,expires_at)
 VALUES(?,?,'link.created',?,?,?,?,unixepoch()-?,unixepoch()-?,unixepoch(),unixepoch()+?)`,
			id, target, id, row.body, row.state, row.attempts, row.age, row.age, row.remaining)
	}
	if err := h.Resume(t.Context()); err != nil {
		t.Fatal(err)
	}
	if hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE state='failed' AND attempts=3") != 1 ||
		hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE state='expired'") != 2 ||
		hookCount(t, db, "SELECT count(*) FROM webhook_deliveries WHERE payload IS NULL") != 4 ||
		hookCount(t, db, "SELECT count(*) FROM webhook_deliveries") != 4 {
		t.Fatal("attempt, expiry or receipt retention violation")
	}
}
