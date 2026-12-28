package tests

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func TestKeyAndWebhookOneTimeSecrets(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	req := httptest.NewRequest(http.MethodPost, "/settings/keys", strings.NewReader("name=fixture"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	if res.Code != 200 || !strings.Contains(res.Body.String(), "lk_live_") || res.Header().Get("Location") != "" || !strings.Contains(res.Header().Get("Cache-Control"), "no-store") || res.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatal("key not returned privately in form response")
	}
	if res := get(t, h, "/settings?new_key=do-not-display"); res.Code != 303 || strings.Contains(res.Body.String()+res.Header().Get("Location"), "do-not-display") {
		t.Fatal("legacy credential reflected")
	}
	resp, data := jsonReq(t, h, "POST", "/api/keys", `{"name":"Account test"}`)
	if resp.Code != 201 {
		t.Fatal(resp.Code)
	}
	secret := data["secret"].(string)
	keyID := data["api_key"].(map[string]any)["id"].(string)
	if strings.Contains(get(t, h, "/api/keys?scope=mine").Body.String(), secret) {
		t.Fatal("key visible a second time")
	}
	auth := func() int {
		r := httptest.NewRequest("GET", "/api/links", nil)
		r.Header.Set("Authorization", "Bearer "+secret)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		return rec.Code
	}
	if auth() != 200 {
		t.Fatal("valid key rejected")
	}
	if rec, _ := jsonReq(t, h, "DELETE", "/api/keys/"+keyID+"?scope=mine", ""); rec.Code != 200 || auth() != 401 {
		t.Fatal("revoked key fell back to the browser session")
	}
	// Register and edit only. This synthetic endpoint is never contacted.
	resp, data = jsonReq(t, h, "POST", "/api/webhooks", `{"url":"https://1.1.1.1/fixture-private","events":["link.deleted"],"compact":true}`)
	if resp.Code != 201 || data["compact"] != true {
		t.Fatal("hook registration")
	}
	id := data["id"].(string)
	sign := data["signing_secret"].(string)
	if len(sign) < 32 {
		t.Fatal("missing signing key")
	}
	resp, data = jsonReq(t, h, "PATCH", "/api/webhooks/"+id, `{"rotate":true}`)
	if resp.Code != 200 || data["signing_secret"] == sign || data["signing_secret"] == nil {
		t.Fatal("rotation failed")
	}
	rotated := data["signing_secret"].(string)
	resp, data = jsonReq(t, h, "PATCH", "/api/webhooks/"+id, `{"events":["link.created","link.expired"],"is_active":false}`)
	if resp.Code != 200 || data["is_active"] != false || data["events"] != "link.created,link.expired" || data["signing_secret"] != nil {
		t.Fatal("event editing")
	}
	for _, path := range []string{"/settings", "/api/webhooks?scope=mine"} {
		html := get(t, h, path).Body.String()
		if strings.Contains(html, sign) || strings.Contains(html, rotated) || strings.Contains(html, "signing_secret") || path == "/settings" && strings.Contains(html, "fixture-private") {
			t.Fatal("private values in shell or list")
		}
	}
	for _, bad := range []string{`{"events":[]}`, `{"events":["unknown"]}`, `{"url":"https://other.example"}`} {
		if rec, _ := jsonReq(t, h, "PATCH", "/api/webhooks/"+id, bad); rec.Code != 400 {
			t.Fatal("invalid edit accepted")
		}
	}
	if rec, _ := jsonReq(t, h, "DELETE", "/api/webhooks/"+id+"?scope=mine", ""); rec.Code != 200 {
		t.Fatal("could not remove webhook")
	}
}

func TestCompactWebhookRetryOwnershipAndExpiry(t *testing.T) {
	db, cache, _, done := setupTestDB(t)
	defer done()
	type delivery struct{ body, signature, event, id, path string }
	calls := make(chan delivery, 12)
	fail := atomic.Bool{}
	fail.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		calls <- delivery{string(b), r.Header.Get("X-LinkUp-Signature"), r.Header.Get("X-LinkUp-Event"), r.Header.Get("X-LinkUp-Delivery"), r.URL.Path}
		if fail.Swap(false) {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(204)
	}))
	defer server.Close()
	next := func() delivery {
		select {
		case event := <-calls:
			return event
		case <-time.After(3 * time.Second):
			t.Fatal("expected event")
			return delivery{}
		}
	}
	hooks := services.NewWebhookService(db)
	hooks.AllowReservedTargetsForTesting()
	defer drainHooks(t, hooks)
	links := services.NewLinkService(db, cache, hooks, "site.example")
	wh, err := hooks.Create(models.CreateWebhookRequest{URL: server.URL + "/only-owner", Events: []string{"link.created", "link.expired"}, Compact: true}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := hooks.Create(models.CreateWebhookRequest{URL: server.URL + "/unrelated", Events: []string{"*"}}, "global"); err != nil {
		t.Fatal(err)
	}
	if _, err := hooks.Update(t.Context(), wh.ID, "another", models.UpdateWebhookRequest{Rotate: true}); err == nil {
		t.Fatal("rotated another owner's credential")
	}
	expiry := time.Now().Add(time.Minute).Unix()
	link, _, err := links.Create(models.CreateLinkRequest{CustomSlug: "test-compact", URL: "https://target.example/file?utm_source=secret", Title: "confidential", PIN: "test-value", ExpiresAt: &expiry}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	first, retry := next(), next()
	if first != retry || first.id == "" || first.event != "link.created" || first.path != "/only-owner" || first.signature != "sha256="+computeTestHMAC([]byte(first.body), wh.Secret) {
		t.Fatal("retry must preserve delivery id, signature and payload")
	}
	var payload struct {
		Data map[string]any `json:"data"`
	}
	if json.Unmarshal([]byte(first.body), &payload) != nil || len(payload.Data) != 3 || payload.Data["slug"] != link.Slug || payload.Data["id"] != link.ID || strings.Contains(first.body, "target.example") || strings.Contains(first.body, "confidential") {
		t.Fatal("unexpected data sent")
	}
	rotated, err := hooks.Update(t.Context(), wh.ID, "owner", models.UpdateWebhookRequest{Rotate: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range []int64{expiry - 1, expiry, expiry + 1} {
		if err := hooks.DispatchExpired(t.Context(), n-1, n); err != nil {
			t.Fatal(err)
		}
	}
	event := next()
	if event.event != "link.expired" || event.signature != "sha256="+computeTestHMAC([]byte(event.body), rotated.Secret) {
		t.Fatal("expiry delivery or signature incorrect")
	}
	// Arrival at the receiver precedes the sender's durable acknowledgement.
	waitForWebhook(t, func() bool {
		return hookCount(t, db, `SELECT count(*) FROM webhook_deliveries WHERE event='link.expired' AND state='delivered'`) == 1
	})
	paused := false
	if _, err := hooks.Update(t.Context(), wh.ID, "owner", models.UpdateWebhookRequest{IsActive: &paused}); err != nil {
		t.Fatal(err)
	}
	hooks.Dispatch("link.created", link, "owner")
	select {
	case <-calls:
		t.Fatal("unexpected duplicate or cross-account event")
	case <-time.After(150 * time.Millisecond):
	}
	list, err := hooks.List("owner", false)
	if err != nil || len(list) != 1 || list[0].Secret != "" || list[0].IsActive || list[0].Delivery == nil || list[0].Delivery.Status != 204 || list[0].Delivery.Event != "link.expired" {
		t.Fatal("incorrect webhook state or missing delivery report")
	}
}

func TestVisitorReasonAndPrivacy(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	one := 1
	past := time.Now().Add(-time.Minute).Unix()
	for _, state := range []string{"paused", "expired", "spent", "pin"} {
		req := models.CreateLinkRequest{URL: "https://private.example/secret", CustomSlug: "check-" + state, Title: "hidden-title"}
		switch state {
		case "expired":
			req.ExpiresAt = &past
		case "spent":
			req.MaxClicks = &one
		case "pin":
			req.PIN = "fixture-pin"
		}
		l, _, err := s.Create(req, "owner")
		if err != nil {
			t.Fatal(err)
		}
		if state == "paused" {
			active := false
			if _, err = s.Update(l.ID, models.UpdateLinkRequest{IsActive: &active}, "owner", false); err != nil {
				t.Fatal(err)
			}
		}
		if state == "spent" && get(t, h, "/"+l.Slug).Code != 302 {
			t.Fatal("missing final click")
		}
		for _, path := range []string{"/", "/preview/", "/pin/"} {
			rec := get(t, h, path+l.Slug)
			if state != "pin" && (rec.Code != 410 || !strings.Contains(rec.Body.String(), `data-state="`+state+`"`)) {
				t.Fatalf("unexpected state %s on %s", state, path)
			}
			for _, bad := range []string{"private.example", "hidden-title", "fixture-pin"} {
				if strings.Contains(rec.Body.String(), bad) {
					t.Fatal("visitor received private data")
				}
			}
		}
	}
}

func TestInlinePINDoesNotPutPOSTInHistory(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	one := 1
	link, _, err := s.Create(models.CreateLinkRequest{CustomSlug: "visitor-inline", URL: "https://atlas.example/claim?item=3", Title: "owner-only", PIN: "fixture", MaxClicks: &one}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	submit := func(pin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/pin/"+link.Slug, strings.NewReader("continue=inline&pin="+pin))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Header().Get("Location") != "" || rec.Header().Get("Referrer-Policy") != "no-referrer" || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") || strings.Contains(rec.Body.String(), "owner-only") || strings.Contains(rec.Body.String(), "fixture") {
			t.Fatal("PIN response included a redirect, cacheable or private data")
		}
		return rec
	}
	if resp := submit("wrong"); resp.Code != 401 || strings.Contains(resp.Body.String(), "atlas.example") {
		t.Fatal("wrong PIN exposed target")
	}
	resp := submit("fixture")
	var fields map[string]string
	if resp.Code != 200 || json.Unmarshal(resp.Body.Bytes(), &fields) != nil || len(fields) != 1 || fields["target"] != link.TargetURL {
		t.Fatal("inline PIN did not return exactly the verified URL")
	}
	for _, resp := range []*httptest.ResponseRecorder{get(t, h, "/pin/"+link.Slug), submit("fixture")} {
		if resp.Code != 410 || strings.Contains(resp.Body.String(), "atlas.example") {
			t.Fatal("exhausted link reopened")
		}
	}
	if current, err := s.GetByID(link.ID); err != nil || current.ClickCount != 1 {
		t.Fatal("failed PIN, back or retry took an extra click")
	}
}

func TestWebhookPauseDuringRetryAndDrain(t *testing.T) {
	db, _, _, done := setupTestDB(t)
	defer done()
	first := make(chan struct{}, 2)
	var count atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if count.Add(1) == 1 {
			first <- struct{}{}
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer receiver.Close()
	hooks := services.NewWebhookService(db)
	hooks.AllowReservedTargetsForTesting()
	wh, err := hooks.Create(models.CreateWebhookRequest{URL: receiver.URL, Events: []string{"link.deleted"}, Compact: true}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	notice := &models.Link{CreatedBy: "owner", Slug: "fixture"}
	hooks.Dispatch("link.deleted", notice, "owner")
	select {
	case <-first:
	case <-time.After(2 * time.Second):
		t.Fatal("first delivery missing")
	}
	active := false
	if _, err = hooks.Update(t.Context(), wh.ID, "owner", models.UpdateWebhookRequest{IsActive: &active}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if err = hooks.Drain(ctx); err != nil {
		t.Fatal(err)
	}
	if count.Load() != 1 {
		t.Fatal("paused endpoint received a retry")
	}
}

func TestWebhookLateRegistrationAndDeadline(t *testing.T) {
	db, _, _, done := setupTestDB(t)
	defer done()
	hooks := services.NewWebhookService(db)
	hooks.AllowReservedTargetsForTesting()
	arrived := make(chan string, 3)
	release := make(chan struct{})
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		arrived <- r.URL.Path
		if r.URL.Path == "/old" {
			select {
			case <-release:
			case <-r.Context().Done():
			}
		}
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	defer close(release)
	now := time.Now().Unix()
	for _, path := range []string{"/late", "/old"} {
		wh, err := hooks.Create(models.CreateWebhookRequest{URL: receiver.URL + path, Events: []string{"link.expired"}}, "owner")
		if err != nil {
			t.Fatal(err)
		}
		if path == "/old" {
			if _, err = db.Exec("UPDATE webhooks SET created_at=? WHERE id=?", now-40, wh.ID); err != nil {
				t.Fatal(err)
			}
		}
	}
	expiry := now - 12
	hooks.Dispatch("link.expired", &models.Link{CreatedBy: "owner", Slug: "fixture", ExpiresAt: &expiry}, "owner")
	select {
	case p := <-arrived:
		if p != "/old" {
			t.Fatal("new endpoint got a historical event")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("missing event")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if !errors.Is(hooks.Drain(ctx), context.DeadlineExceeded) {
		t.Fatal("slow endpoint should hit shutdown deadline")
	}
	ctx, stop := context.WithTimeout(t.Context(), time.Second)
	defer stop()
	if err := hooks.Drain(ctx); err != nil {
		t.Fatal("outstanding webhook was not cancelled")
	}
	if len(arrived) > 0 {
		t.Fatal("unexpected delivery")
	}
}
func TestMalformedBearerNeverFallsBackToSession(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	for _, v := range []string{"Bearer", "BEARER invalid", "bearer invalid token", "Bearer  "} {
		r := httptest.NewRequest("GET", "/api/keys?scope=mine", nil)
		r.Header.Set("Authorization", v)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 401 {
			t.Fatal("invalid bearer used a browser session")
		}
	}
}
