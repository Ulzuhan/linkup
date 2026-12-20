package tests

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func simultaneous(t *testing.T, router http.Handler, n int, request func() *http.Request) map[int]int {
	t.Helper()
	start := make(chan struct{})
	answers := make(chan *httptest.ResponseRecorder, n)
	var ready sync.WaitGroup
	ready.Add(n)
	for range n {
		go func() {
			req := request()
			rec := httptest.NewRecorder()
			ready.Done()
			<-start
			router.ServeHTTP(rec, req)
			answers <- rec
		}()
	}
	ready.Wait()
	close(start)
	counts := map[int]int{}
	for range n {
		rec := <-answers
		counts[rec.Code]++
		if rec.Code != 301 && rec.Code != 302 && rec.Header().Get("Location") != "" {
			t.Errorf("status %d disclosed a target", rec.Code)
		}
	}
	return counts
}

func pinPost(slug, pin string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "/pin/"+slug, strings.NewReader("pin="+pin))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	return r
}

func TestConcurrentClickLimits(t *testing.T) {
	router, svc, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	for _, tc := range []struct {
		slug, pin    string
		n, max, code int
	}{
		{"once", "", 32, 1, 302},
		{"twice", "", 24, 2, 301},
		{"limited-pin", "2468", 8, 1, 302},
		{"several", "", 32, 7, 302},
		{"without-limit", "", 32, 0, 302},
	} {
		t.Run(tc.slug, func(t *testing.T) {
			link, _, err := svc.Create(models.CreateLinkRequest{
				URL: "https://site.example/read", CustomSlug: tc.slug, PIN: tc.pin,
				MaxClicks: &tc.max, RedirectType: tc.code,
				ABVariants: []models.ABVariant{
					{Name: "Alpha", Weight: 1, TargetURL: "https://site.example/a"},
					{Name: "Beta", Weight: 1, TargetURL: "https://site.example/b"},
				},
			}, "owner")
			if err != nil {
				t.Fatal(err)
			}
			counts := simultaneous(t, router, tc.n, func() *http.Request {
				if tc.pin != "" {
					return pinPost(tc.slug, tc.pin)
				}
				return httptest.NewRequest(http.MethodGet, "/"+tc.slug, nil)
			})
			want := tc.max
			if want == 0 {
				want = tc.n
			}
			if counts[tc.code] != want || counts[410] != tc.n-want {
				t.Fatalf("unexpected redirects %v", counts)
			}
			stored, err := svc.GetByID(link.ID)
			if err != nil {
				t.Fatal(err)
			}
			if stored.ClickCount != want || stored.LastClickedAt == nil || *stored.LastClickedAt < stored.CreatedAt {
				t.Fatalf("stored %d, want %d and last_clicked_at", stored.ClickCount, want)
			}
			if tc.pin != "" {
				want = 0
			}
			if got := stored.ABVariants[0].ClickCount + stored.ABVariants[1].ClickCount; got != want {
				t.Fatalf("variant total %d, want %d", got, want)
			}
		})
	}
}

func TestParallelPINAttemptsShareOneBudget(t *testing.T) {
	router, svc, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	link, _, err := svc.Create(models.CreateLinkRequest{URL: "https://site.example/pin", CustomSlug: "pin-budget", PIN: "2468"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	counts := simultaneous(t, router, 8, func() *http.Request { return pinPost(link.Slug, "0000") })
	if counts[401] != 5 || counts[429] != 3 {
		t.Fatalf("wrong attempt totals %v", counts)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, pinPost(link.Slug, "2468"))
	if rec.Code != 429 || rec.Header().Get("Retry-After") == "" {
		t.Fatal("locked PIN allowed a comparison")
	}
	locked := get(t, router, "/pin/"+link.Slug)
	wait := locked.Header().Get("Retry-After")
	if locked.Code != http.StatusTooManyRequests || wait == "" ||
		!strings.Contains(locked.Body.String(), `data-retry="`+wait+`"`) ||
		strings.Contains(locked.Body.String(), "site.example") {
		t.Fatal("refreshing the PIN form must reflect the same lock without disclosing the target")
	}
	stored, err := svc.GetByID(link.ID)
	if err != nil || stored.ClickCount != 0 || stored.LastClickedAt != nil {
		t.Fatal("failed PIN attempt spent a click")
	}
}

func TestOpenRejectsStalePINAndCancelledVisit(t *testing.T) {
	_, _, svc, cleanup := setupTestDB(t)
	defer cleanup()
	link, _, err := svc.Create(models.CreateLinkRequest{URL: "https://site.example/pin", CustomSlug: "fresh-pin", PIN: "2468"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	replacement := "9876"
	current, err := svc.Update(link.ID, models.UpdateLinkRequest{PIN: &replacement}, "owner", false)
	if err != nil {
		t.Fatal(err)
	}
	for _, proof := range []*models.Link{nil, link} {
		if _, target, err := svc.Open(t.Context(), "", link.Slug, proof, nil); !errors.Is(err, services.ErrPINRequired) || target != "" {
			t.Fatal("old PIN snapshot accepted")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, dest, err := svc.Open(ctx, "", link.Slug, current, nil); !errors.Is(err, context.Canceled) || dest != "" {
		t.Fatal("cancelled request authorized")
	}
	stored, err := svc.GetByID(link.ID)
	if err != nil || stored.ClickCount != 0 {
		t.Fatal("unverified request spent a click")
	}
}

func TestUncommittedRedirectNeverLeavesServer(t *testing.T) {
	r, svc, cleanup := setupPublicServerWithLinks(t)
	_, _, err := svc.Create(models.CreateLinkRequest{URL: "https://destination.example/unavailable", CustomSlug: "store-offline"}, "owner")
	// Simulate storage failure with a warm cached link.
	cleanup()
	if err != nil {
		t.Fatal(err)
	}
	rec := get(t, r, "http://localhost/store-offline")
	if rec.Code != 503 || rec.Header().Get("Location") != "" || strings.Contains(rec.Body.String(), "destination.example") || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("unexpected response on failed write: %d", rec.Code)
	}
}

func TestCachedRootCannotOverrideCustomLink(t *testing.T) {
	_, cache, svc, cleanup := setupTestDB(t)
	defer cleanup()
	domain := "studio.example"
	for _, host := range []string{domain, ""} {
		dest := "https://site.example/root"
		if host != "" {
			dest = "https://site.example/studio"
		}
		if _, _, err := svc.Create(models.CreateLinkRequest{URL: dest, CustomSlug: "guide", Domain: host}, "owner"); err != nil {
			t.Fatal(err)
		}
	}
	cache.Clear()
	root, err := svc.Resolve("", "guide")
	if err != nil {
		t.Fatal(err)
	}
	link, dest, err := svc.Open(t.Context(), domain, "guide", nil, nil)
	if err != nil || link.Domain != domain || dest != "https://site.example/studio" {
		t.Fatal("cached root won over custom domain")
	}
	if got, err := svc.GetByID(root.ID); err != nil || got.ClickCount != 0 {
		t.Fatal("wrong link charged")
	}
	if fallback, _, err := svc.Open(t.Context(), "other.example", "guide", nil, nil); err != nil || fallback.ID != root.ID {
		t.Fatal("default alias fallback failed")
	}
}

func TestVariantEditsKeepCommittedCountersAndCleanRoutes(t *testing.T) {
	_, _, svc, cleanup := setupTestDB(t)
	defer cleanup()
	variant := models.ABVariant{Name: "A", TargetURL: "https://site.example/a?utm_source=mail&part=2", Weight: 1, ClickCount: 90}
	link, _, err := svc.Create(models.CreateLinkRequest{URL: "https://site.example/home", CustomSlug: "ab-edit", ABVariants: []models.ABVariant{variant}, LocaleRouting: map[string]string{"DE": "https://site.example/de?fbclid=no&id=1"}}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if link.LocaleRouting["de"] != "https://site.example/de?id=1" || link.ABVariants[0].ClickCount != 0 {
		t.Fatal("unclean locale or client counter")
	}
	route := func(l *models.Link) (string, string) { return l.ABVariants[0].TargetURL, "A" }
	if _, url, err := svc.Open(t.Context(), "", link.Slug, nil, route); err != nil || url != "https://site.example/a?part=2" {
		t.Fatal("variant routing failed")
	}
	variant.TargetURL = "https://site.example/new?gclid=gone"
	variants := []models.ABVariant{variant}
	locales := map[string]string{"fr": "https://site.example/fr?utm_medium=gone&q=ok"}
	updated, err := svc.Update(link.ID, models.UpdateLinkRequest{ABVariants: &variants, LocaleRouting: &locales}, "owner", false)
	if err != nil {
		t.Fatal(err)
	}
	if updated.ABVariants[0].ClickCount != 1 || updated.ABVariants[0].TargetURL != "https://site.example/new" || updated.LocaleRouting["fr"] != "https://site.example/fr?q=ok" {
		t.Fatal("editing a rule lost a click or preserved a tracker")
	}
}

func TestStorageGuardChecksCurrentBudget(t *testing.T) {
	db, _, svc, cleanup := setupTestDB(t)
	defer cleanup()
	one := 1
	link, _, err := svc.Create(models.CreateLinkRequest{CustomSlug: "budget-guard", URL: "https://site.example/guide", MaxClicks: &one}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	// Exercise a stale cache with the same test connection pool.
	if _, err = db.Exec("UPDATE links SET click_count = 1 WHERE id = ?", link.ID); err != nil {
		t.Fatal(err)
	}
	current, dest, err := svc.Open(t.Context(), "", link.Slug, nil, nil)
	if !errors.Is(err, services.ErrLinkEnded) || dest != "" || current == nil || current.ClickCount != 1 {
		t.Fatal("stale entry authorized a redirect")
	}
	stored, err := svc.GetByID(link.ID)
	if err != nil || stored.ClickCount != 1 || stored.LastClickedAt != nil {
		t.Fatal("exhausted record changed")
	}
}

func TestClickLimitSurvivesDeleteAndReuse(t *testing.T) {
	_, _, svc, cleanup := setupTestDB(t)
	defer cleanup()
	req := models.CreateLinkRequest{CustomSlug: "replace-me", URL: "https://site.example/before", PIN: "2468"}
	original, _, err := svc.Create(req, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Delete(original.ID, "owner", false); err != nil {
		t.Fatal(err)
	}
	req.URL = "https://site.example/after"
	req.PIN = ""
	after, _, err := svc.Create(req, "owner")
	if err != nil {
		t.Fatal(err)
	}
	if _, dest, err := svc.Open(t.Context(), "", req.CustomSlug, original, nil); !errors.Is(err, services.ErrPINRequired) || dest != "" {
		t.Fatal("stale PIN used after alias reassignment")
	}
	stored, err := svc.GetByID(after.ID)
	if err != nil || stored.ClickCount != 0 {
		t.Fatal("unrelated link charged")
	}
}
