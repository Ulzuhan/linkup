package tests

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

const simulationPath = "/api/library/simulate"

// A redirect may commit on either side of the rename. Match the breakdown to
// the targets actually returned, including when two owners reuse a name.
func TestEditorConcurrentRetirementIsScopedToTheLink(t *testing.T) {
	_, _, svc, done := setupTestDB(t)
	defer done()
	const visits = 32
	old := models.ABVariant{Name: "A", TargetURL: "https://site.example/a", Weight: 1}
	next := models.ABVariant{Name: "B", TargetURL: "https://site.example/b", Weight: 1}
	route := func(l *models.Link) (string, string) {
		v := l.ABVariants[0]
		return v.TargetURL, v.Name
	}
	totals := map[string]int{"first": visits + 2, "second": 1}
	for _, owner := range []string{"first", "second"} {
		link, _, err := svc.Create(models.CreateLinkRequest{
			CustomSlug: owner, URL: "https://site.example/", ABVariants: []models.ABVariant{old},
		}, owner)
		if err != nil {
			t.Fatal(err)
		}
		visit := func() string {
			_, target, err := svc.Open(t.Context(), "", link.Slug, nil, route)
			if err != nil {
				t.Error(err)
			}
			return target
		}
		replace := func(variants ...models.ABVariant) {
			if _, err := svc.Update(link.ID, models.UpdateLinkRequest{ABVariants: &variants}, owner, false); err != nil {
				t.Error(err)
			}
		}
		want := map[string]int{visit(): 1}
		if owner == "first" {
			start := make(chan struct{})
			targets := make(chan string, visits)
			var group sync.WaitGroup
			for range visits {
				group.Go(func() {
					<-start
					targets <- visit()
				})
			}
			close(start)
			replace(next)
			group.Wait()
			close(targets)
			for target := range targets {
				want[target]++
			}
			want[visit()]++
		}
		replace()
		page, err := svc.Library(t.Context(), owner, services.LibraryQuery{Scope: "all", Size: 25, Page: 1, Sort: "recent"})
		if err != nil || len(page.Items) != 1 || page.Items[0].ID != link.ID || page.Items[0].ClickCount != totals[owner] {
			t.Fatalf("unexpected page or total for %s: %v", owner, err)
		}
		expected := []services.VariantCount{{Name: old.Name, Clicks: want[old.TargetURL]}}
		if owner == "first" {
			expected = append(expected, services.VariantCount{Name: next.Name, Clicks: want[next.TargetURL]})
		}
		if !slices.Equal(page.Items[0].Archived, expected) {
			t.Fatalf("got %v, want %v", page.Items[0].Archived, expected)
		}
	}
}

func simulateDraft(t *testing.T, h http.Handler, d services.SimulationDraft) services.Simulation {
	t.Helper()
	data, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	r, _ := jsonReq(t, h, http.MethodPost, simulationPath, string(data))
	var out services.Simulation
	if r.Code != 200 || r.Header().Get("Location") != "" || !strings.Contains(r.Header().Get("Cache-Control"), "no-store") || json.Unmarshal(r.Body.Bytes(), &out) != nil {
		t.Fatalf("simulate: %d %s", r.Code, r.Body)
	}
	return out
}

func TestEditorSimulatesWithoutConsumingLinkOrWriteBudget(t *testing.T) {
	h, svc, _, done := setupTestServer(t)
	defer done()
	limit := 1
	l, _, err := svc.Create(models.CreateLinkRequest{URL: "https://site.example/main", CustomSlug: "orbit", MaxClicks: &limit}, "dev-user-id")
	if err != nil {
		t.Fatal(err)
	}
	before, err := svc.GetByID(l.ID)
	if err != nil {
		t.Fatal(err)
	}
	d := services.SimulationDraft{Slug: l.Slug, Device: "ios", Language: "es-es", Targets: map[string]string{"main": l.TargetURL, "ios": "https://site.example/app", "android": "https://site.example/app", "lang-es": "site.example/es?utm_source=l&lang=es#logo", "lang-es-mx": "https://site.example/mx"}}
	expect := func(state, winner string) services.Simulation {
		t.Helper()
		out := simulateDraft(t, h, d)
		if out.State != state || out.Winner != winner {
			t.Fatalf("want %s %s got %+v", state, winner, out)
		}
		return out
	}
	expect("ok", "ios")
	d.Device = "android"
	expect("ok", "android")
	d.Device = "desktop"
	if out := expect("ok", "lang-es"); out.Clean["lang-es"] != "https://site.example/es?lang=es#logo" || !slices.Equal(out.Removed["lang-es"], []string{"utm_source"}) {
		t.Fatal(out)
	}
	d.Language = "es-MX"
	expect("ok", "lang-es-mx")
	d.Language = "es-mx"
	expect("ok", "lang-es-mx")
	d.Language = "fr"
	expect("ok", "main")
	d.Language = "es"
	d.Weights = []int{5, 3, 2}
	for _, v := range []string{"v0", "v1", "v2"} {
		d.Targets[v] = "https://suite.example/" + v
	}
	for _, v := range []string{"v0", "v1", "v2"} {
		d.Pick = v
		expect("ok", v)
	}
	d.Pick = ""
	for range 65 {
		out := simulateDraft(t, h, d)
		if out.State != "ok" || !slices.Contains([]string{"v0", "v1", "v2"}, out.Winner) {
			t.Fatal(out)
		}
	}
	d.Protected = true
	expect("locked", "")
	d.Granted = true
	expect("ok", "main")
	d.Clicks = 8
	d.Limit = 8
	expect("spent", "")
	d.Expiry = time.Now().Unix()
	expect("expired", "")
	d.Paused = true
	expect("paused", "")
	after, err := svc.GetByID(l.ID)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("preview changed the stored link")
	}
	r, _ := jsonReq(t, h, "PATCH", "/api/links/"+l.ID, `{"title":"valid write"}`)
	if r.Code != 200 {
		t.Fatal("previews used the write allowance", r.Code)
	}
	if got := get(t, h, "/orbit").Code; got != 302 {
		t.Fatalf("preview used the link's last click: %d", got)
	}
}

func TestEditorInputAndAuthentication(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	public, cleanup := setupPublicServer(t)
	defer cleanup()
	if r, _ := jsonReq(t, public, "POST", simulationPath, "{}"); r.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated preview: %d", r.Code)
	}
	for _, body := range []string{`{"pin":"1234"}`, `{"link_id":"anything"}`, `{}{}`, strings.Repeat(" ", 262145) + "{}"} {
		if r, _ := jsonReq(t, h, "POST", simulationPath, body); r.Code != 400 {
			t.Fatalf("accepted invalid input %d", r.Code)
		}
	}
	r := httptest.NewRecorder()
	h.ServeHTTP(r, httptest.NewRequest("POST", simulationPath, strings.NewReader("{}")))
	if r.Code != 415 {
		t.Fatal(r.Code)
	}
	d := services.SimulationDraft{Device: "desktop", Slug: "auth", Targets: map[string]string{"main": "https://app.example/home", "ios": "ftp://example.org", "lang-es": "", "v0": "https://127.0.0.1"}, Weights: []int{0}}
	out := simulateDraft(t, h, d)
	for _, key := range []string{"slug", "ios", "lang-es", "v0", "weights"} {
		if out.State != "invalid" || out.Errors[key] == "" || out.Winner != "" {
			t.Fatalf("missed %s: %+v", key, out)
		}
	}
}

func TestEditorLargeWeightsAndInvalidVisitor(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	d := services.SimulationDraft{
		Device: "desktop",
		Targets: map[string]string{
			"main": "https://site.example",
			"v0":   "https://site.example/first",
			"v1":   "https://site.example/second",
		},
		Weights: []int{2000001, 1},
		Pick:    "v1",
	}
	if out := simulateDraft(t, h, d); out.State != "ok" || out.Winner != "v1" {
		t.Fatalf("changing an arbitrary ratio should not be required: %+v", out)
	}
	d.Device = "invalid"
	d.Pick = "v2"
	if out := simulateDraft(t, h, d); out.State != "invalid" || out.Errors["visitor"] == "" || out.Errors["pick"] == "" {
		t.Fatal(out)
	}
	if strconv.IntSize == 64 {
		d.Device, d.Pick = "desktop", ""
		maxSafe := int64(1<<53 - 1)
		d.Weights[0] = int(maxSafe)
		if out := simulateDraft(t, h, d); out.State != "invalid" || out.Errors["weights"] == "" {
			t.Fatal("accepted an imprecise total")
		}
	}
}

func TestEditorArchivesAndRollsBackWithLink(t *testing.T) {
	db, _, svc, done := setupTestDB(t)
	defer done()
	const user = "owner"
	v := models.ABVariant{Name: "Aurora", Weight: 40, TargetURL: "https://site.example/a"}
	row, _, err := svc.Create(models.CreateLinkRequest{CustomSlug: "archive", URL: "https://site.example/", ABVariants: []models.ABVariant{v}}, user)
	if err != nil {
		t.Fatal(err)
	}
	route := func(l *models.Link) (string, string) { return l.ABVariants[0].TargetURL, l.ABVariants[0].Name }
	click := func() {
		t.Helper()
		if _, _, err := svc.Open(t.Context(), "", row.Slug, nil, route); err != nil {
			t.Fatal(err)
		}
	}
	list := func() services.LibraryItem {
		t.Helper()
		page, err := svc.Library(t.Context(), user, services.LibraryQuery{Scope: "all", Size: 25, Page: 1, Sort: "recent"})
		if err != nil || len(page.Items) != 1 {
			t.Fatalf("page: %v %+v", err, page)
		}
		return page.Items[0]
	}
	click()
	v.Weight = 80
	v.ClickCount = 12345
	change := func(variants ...models.ABVariant) (*models.Link, error) {
		return svc.Update(row.ID, models.UpdateLinkRequest{ABVariants: &variants}, user, false)
	}
	updated, err := change(v)
	if err != nil || updated.ABVariants[0].ClickCount != 1 || len(list().Archived) != 0 {
		t.Fatal("reweight lost a click or trusted client counters")
	}
	if _, err = db.Exec(`CREATE TRIGGER simulate_failed_update BEFORE UPDATE ON links BEGIN SELECT RAISE(ABORT,'interrupted'); END;`); err != nil {
		t.Fatal(err)
	}
	if _, err = change(); err == nil || len(list().Archived) != 0 {
		t.Fatal("retired a live variant after a failed edit")
	}
	if _, err = db.Exec("DROP TRIGGER simulate_failed_update"); err != nil {
		t.Fatal(err)
	}
	click()
	second := v
	second.Name = "Nova"
	if _, err = change(second); err != nil {
		t.Fatal(err)
	}
	first := list()
	if first.ABVariants[0].ClickCount != 0 || !slices.Equal(first.Archived, []services.VariantCount{{Name: "Aurora", Clicks: 2}}) {
		t.Fatalf("rename: %+v", first)
	}
	click()
	if _, err = change(v); err != nil {
		t.Fatal(err)
	}
	click()
	if _, err = change(); err != nil {
		t.Fatal(err)
	}
	final := list()
	if final.ClickCount != 4 || final.LastClickedAt == nil || !final.IsActive || final.Slug != row.Slug || len(final.ABVariants) != 0 || !slices.Equal(final.Archived, []services.VariantCount{{Name: "Aurora", Clicks: 3}, {Name: "Nova", Clicks: 1}}) {
		t.Fatalf("retirement: %+v", final)
	}
	page, err := svc.Library(t.Context(), "other-owner", services.LibraryQuery{Scope: "all", Size: 25, Page: 1, Sort: "recent"})
	if err != nil || len(page.Items) != 0 {
		t.Fatal("foreign history")
	}
	if err = svc.Delete(row.ID, user, false); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = db.QueryRow("SELECT COUNT(*) FROM link_variant_history").Scan(&count); err != nil || count != 0 {
		t.Fatal("orphaned counters")
	}
}
