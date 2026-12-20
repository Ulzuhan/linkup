package tests

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/database"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

const analyticsURL = "/api/library/analytics"

func analytics(t *testing.T, h http.Handler, q string) services.AnalyticsReport {
	t.Helper()
	r := get(t, h, analyticsURL+"?"+q)
	var out services.AnalyticsReport
	if r.Code != 200 || r.Header().Get("Cache-Control") != "private, no-store" || json.Unmarshal(r.Body.Bytes(), &out) != nil {
		t.Fatalf("analytics read failed: %d %.100s", r.Code, r.Body.String())
	}
	for _, v := range []string{"target_url", "original_url", "pin_hash", "created_by", "locale_routing", "private.example", "other-account"} {
		if strings.Contains(r.Body.String(), v) {
			t.Fatal("unexpected analytics field", v)
		}
	}
	return out
}

func TestAnalyticsPersonalSnapshot(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	folder := mustCreateFolder(t, h, "Team")
	req := models.CreateLinkRequest{CustomSlug: "visible", Title: "My links", URL: "https://private.example/a", FolderID: &folder, ABVariants: []models.ABVariant{
		{Name: "A", TargetURL: "https://private.example/a", Weight: 2}, {Name: "B", TargetURL: "https://private.example/b", Weight: 1}}}
	l, _, err := s.Create(req, "dev-user-id")
	if err != nil {
		t.Fatal(err)
	}
	req.CustomSlug = "other-account"
	req.FolderID = nil
	other, _, err := s.Create(req, "different")
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"days=1", "days=91", "days=x", "scope=invalid", "owner=different", "scope=all&scope=fav", "link=", "link=%00%FF", "days=7&days=30"} {
		if r := get(t, h, analyticsURL+"?"+q); r.Code != 400 {
			t.Errorf("invalid query %q got %d", q, r.Code)
		}
	}
	for _, q := range []string{"link=" + other.ID, "link=missing", "scope=fav&link=" + l.ID} {
		if r := get(t, h, analyticsURL+"?"+q); r.Code != 404 {
			t.Fatalf("unavailable link returned %d", r.Code)
		}
	}
	if a := analytics(t, h, "scope=0"); len(a.Links) != 0 || a.Total != 1 {
		t.Fatal("folder isolation")
	}
	if a := analytics(t, h, "scope="+folder); len(a.Links) != 1 || a.Folders[1].Count != 1 || a.Links[0].ID != l.ID {
		t.Fatal("missing folder link")
	}
	for _, q := range []string{"days=7", "days=30", "days=90", "link=" + l.ID} {
		a := analytics(t, h, q)
		if len(a.Links) != 1 || a.Total != 1 || len(a.Links[0].Splits) != 1 {
			t.Fatal("wrong selection")
		}
		for _, d := range a.Daily {
			if d != nil {
				t.Fatal("unobserved day shown as zero")
			}
		}
	}
	public, finish := setupPublicServer(t)
	defer finish()
	if r := get(t, public, analyticsURL); r.Code != 401 || !strings.Contains(r.Header().Get("Cache-Control"), "no-store") {
		t.Fatal("missing auth")
	}
}

func TestAnalyticsOnlyAdmittedRedirects(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	for _, pin := range []string{"", "1234"} {
		limit := 5
		l, _, err := s.Create(models.CreateLinkRequest{URL: "https://private.example/x", PIN: pin, MaxClicks: &limit, ABVariants: []models.ABVariant{{Name: "A", TargetURL: "https://private.example/a", Weight: 1}}}, "dev-user-id")
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range []*http.Request{httptest.NewRequest("HEAD", "/"+l.Slug, nil), httptest.NewRequest("GET", "/preview/"+l.Slug, nil), httptest.NewRequest("GET", "/"+l.Slug, nil), pinPost(l.Slug, "wrong")} {
			r.Header.Set("User-Agent", "Slackbot-LinkExpanding 1.0")
			h.ServeHTTP(httptest.NewRecorder(), r)
		}
		if a := analytics(t, h, "link="+l.ID); a.TodayClicks != 0 || a.Links[0].Lifetime != 0 {
			t.Fatal("non-redirect counted")
		}
		counts := simultaneous(t, h, 14, func() *http.Request {
			if pin != "" {
				return pinPost(l.Slug, pin)
			}
			return httptest.NewRequest("GET", "/"+l.Slug, nil)
		})
		if counts[302] != limit {
			t.Fatal(counts)
		}
		a := analytics(t, h, "link="+l.ID)
		x := a.Links[0]
		if a.TodayClicks != limit || x.Lifetime != limit || x.State != "spent" || x.Clicks != 0 || x.Breakdown == nil {
			t.Fatal("inconsistent budget, current or completed totals")
		}
		if (pin == "" && x.Breakdown.Active != limit) || (pin != "" && x.Breakdown.Active != 0) {
			t.Fatal("PIN attributed to variant")
		}
	}
}

func TestAnalyticsAtomicClicksAndSplitChanges(t *testing.T) {
	db, _, s, done := setupTestDB(t)
	defer done()
	a := models.ABVariant{Name: "A", Weight: 50, TargetURL: "https://target.example/first"}
	b := models.ABVariant{Name: "B", Weight: 50, TargetURL: "https://target.example/second"}
	l, _, err := s.Create(models.CreateLinkRequest{CustomSlug: "ab-test", URL: "https://target.example/home", ABVariants: []models.ABVariant{a, b}}, "first")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	visit := func() error {
		_, _, err := s.Open(t.Context(), "", l.Slug, nil, func(x *models.Link) (string, string) { v := x.ABVariants[0]; return v.TargetURL, v.Name })
		return err
	}
	exec(`CREATE TRIGGER fail_day BEFORE INSERT ON link_daily_clicks BEGIN SELECT RAISE(ABORT,'test'); END`)
	if err := visit(); err == nil {
		t.Fatal("accepted partial commit")
	}
	for _, read := range []func() (*models.Link, error){func() (*models.Link, error) { return s.GetByID(l.ID) }, func() (*models.Link, error) { return s.Resolve("", l.Slug) }} {
		x, err := read()
		if err != nil || x.ClickCount != 0 || x.LastClickedAt != nil || x.ABVariants[0].ClickCount != 0 {
			t.Fatal("counter or cache escaped rollback")
		}
	}
	exec("DROP TRIGGER fail_day")
	replace := func(v ...models.ABVariant) error {
		_, err := s.Update(l.ID, models.UpdateLinkRequest{ABVariants: &v}, "first", false)
		return err
	}
	if err := visit(); err != nil {
		t.Fatal(err)
	}
	if err := replace(a, b); err != nil {
		t.Fatal(err)
	}
	a.Weight = 90
	b.Weight = 10
	if err := replace(a, b); err != nil {
		t.Fatal(err)
	}
	if err := visit(); err != nil {
		t.Fatal(err)
	}
	exec(`CREATE TRIGGER fail_stage BEFORE INSERT ON link_splits BEGIN SELECT RAISE(ABORT,'test'); END`)
	if err := replace(b); err == nil {
		t.Fatal("accepted partial edit")
	}
	exec("DROP TRIGGER fail_stage")
	if err := visit(); err != nil {
		t.Fatal(err)
	}
	if err := replace(b); err != nil {
		t.Fatal(err)
	}
	if err := visit(); err != nil {
		t.Fatal(err)
	}
	if err := replace(a, b); err != nil {
		t.Fatal(err)
	}
	if err := visit(); err != nil {
		t.Fatal(err)
	}
	var total, stages, leaks int
	if err := db.QueryRow(`SELECT sum(click_count),count(distinct revision),(SELECT count(*) FROM link_splits WHERE weights LIKE '%target.example%') FROM link_daily_clicks`).Scan(&total, &stages, &leaks); err != nil || total != 5 || stages != 4 || leaks != 0 {
		t.Fatalf("stages %d, clicks %d, leaks %d: %v", stages, total, leaks, err)
	}
	// Move this synthetic sequence to yesterday. The four allocations must
	// remain distinct even if all changes happened in the same UTC second.
	now := time.Now().UTC().Truncate(24 * time.Hour).Unix()
	const d = database.DaySeconds
	exec("UPDATE links SET created_at=?", now-40*d)
	exec("UPDATE link_measurement SET started_at=?", now-13*d+1)
	exec("UPDATE link_splits SET started_at=?,ended_at=CASE WHEN ended_at IS NOT NULL THEN ? END", now-d+5, now-d+5)
	exec("UPDATE link_daily_clicks SET day=?", now-d)
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}
	out, err := s.Analytics(t.Context(), "first", services.AnalyticsQuery{LinkID: l.ID, Days: 7})
	if err != nil {
		t.Fatal(err)
	}
	x := out.Links[0]
	if x.Breakdown.Retired != 3 || x.Breakdown.Active != 2 || x.Lifetime != 5 || x.Clicks != 5 || len(x.Splits) != 4 || *out.Daily[13] != 5 || *out.Daily[12] != 0 || out.Daily[1] != nil || *out.Daily[2] != 0 {
		t.Fatalf("inconsistent report %+v", x)
	}
	for i, want := range []int{1, 2, 1, 1} {
		if x.Splits[i].Variants[0].Clicks != want {
			t.Fatal("wrong revision")
		}
	}
	if err := s.Delete(l.ID, "first", false); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"link_splits", "link_daily_clicks", "link_measurement", "link_variant_history"} {
		var count int
		if err := db.QueryRow("SELECT count(*) FROM " + table).Scan(&count); err != nil || count != 0 {
			t.Fatal("orphan in " + table)
		}
	}
}

func TestAnalyticsOIDCSubjectAndRevocation(t *testing.T) {
	f := newOIDCKeyFixture(t)
	alice, bob := f.login("alice"), f.login("bob")
	a, b := f.newKey(alice), f.newKey(bob)
	first, second := f.newLink(a.Secret, "alice-stats"), f.newLink(b.Secret, "bob-stats")
	if f.call("GET", "/"+first.Slug, "", nil, nil).Code != 302 {
		t.Fatal("expected redirect")
	}
	for _, tc := range []struct {
		cookie     *http.Cookie
		secret     string
		own, other models.Link
		clicks     int
	}{
		{alice, "", first, second, 1}, {nil, a.Secret, first, second, 1}, {bob, "", second, first, 0}, {nil, b.Secret, second, first, 0},
	} {
		r := f.call("GET", analyticsURL, tc.secret, tc.cookie, nil)
		var report services.AnalyticsReport
		if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &report) != nil || len(report.Links) != 1 || report.Links[0].ID != tc.own.ID || report.TodayClicks != tc.clicks || strings.Contains(r.Body.String(), tc.other.ID) {
			t.Fatal("analytics crossed OIDC owners")
		}
		if f.call("GET", analyticsURL+"?link="+tc.other.ID, tc.secret, tc.cookie, nil).Code != 404 {
			t.Fatal("foreign link detail accessible")
		}
	}
	if f.call("DELETE", "/api/keys/"+a.APIKey.ID, a.Secret, nil, nil).Code != 200 {
		t.Fatal("key revocation failed")
	}
	if f.call("GET", analyticsURL, a.Secret, nil, nil).Code != 401 {
		t.Fatal("revoked key read analytics")
	}
	if f.call("GET", analyticsURL, "", alice, nil).Code != 200 {
		t.Fatal("session ownership damaged")
	}
}

func TestAnalyticsCoverageRetentionAndReturn(t *testing.T) {
	db, _, s, done := setupTestDB(t)
	defer done()
	l, _, err := s.Create(models.CreateLinkRequest{CustomSlug: "kept", URL: "https://target.example/"}, "u")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	const d = database.DaySeconds
	today := time.Now().UTC().Truncate(24 * time.Hour)
	now := today.Unix()
	stamp := now - d + 80
	exec("UPDATE links SET created_at=?,click_count=?,last_clicked_at=? WHERE id=?", now-300*d, 43, stamp, l.ID)
	exec("UPDATE link_measurement SET started_at=?,accounted=43", now-222*d)
	exec("INSERT INTO link_variant_history VALUES(?,?,?)", l.ID, "old", 12)
	exec("INSERT INTO link_favorites VALUES(?,?)", l.ID, "u")
	exec("INSERT INTO link_splits VALUES(?,?,?,?,?)", l.ID, 1, now-232*d, now-181*d, "[]")
	for _, age := range []int64{181, 180, 179, 90, 1, 0} {
		exec("INSERT INTO link_daily_clicks VALUES(?,?,0,'',1)", l.ID, now-age*d)
	}
	check := func() {
		t.Helper()
		report, err := s.Analytics(t.Context(), "u", services.AnalyticsQuery{Days: 90, LinkID: l.ID, Scope: "fav"})
		if err != nil {
			t.Fatal(err)
		}
		x := report.Links[0]
		if report.FirstDay != now-180*d || report.TodayClicks != 1 || x.Lifetime != 43 || x.Previous != 2 || x.Clicks != 2 || *report.Daily[0] != 1 || *report.Daily[179] != 1 || x.Breakdown.Retired != 12 {
			t.Fatal("rolling window or lifetime invalid")
		}
	}
	check()
	for range 2 {
		if err = db.PruneAnalytics(t.Context(), today.Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
		if err = db.Migrate(); err != nil {
			t.Fatal(err)
		}
		check()
	}
	var retained, stages int
	if err = db.QueryRow("SELECT count(*),(SELECT count(*) FROM link_splits) FROM link_daily_clicks").Scan(&retained, &stages); err != nil || retained != 5 || stages != 0 {
		t.Fatal("incorrect retention boundary")
	}
	// Simulate a single redirect with a 10.3 writer and no daily increment.
	exec("UPDATE links SET click_count=44")
	if err = db.Migrate(); err != nil {
		t.Fatal(err)
	}
	r, err := s.Analytics(t.Context(), "u", services.AnalyticsQuery{Days: 30, LinkID: l.ID})
	if err != nil || r.Links[0].Lifetime != 44 || r.FirstDay < now || r.TodayClicks != 1 || r.Favorites != 1 {
		t.Fatal("binary return lost counters or invented dates")
	}
	if r.Daily[59] != nil {
		t.Fatal("incomplete continuity displayed as a complete day")
	}
	var recorded int64
	if err = db.QueryRow("SELECT last_clicked_at FROM links").Scan(&recorded); err != nil || recorded != stamp {
		t.Fatal("timestamp changed")
	}
}

func TestAnalyticsOnlySignedInShellLoadsReportCode(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	page := get(t, h, "/?analytics=1&lang=es")
	if page.Code != 200 || !strings.Contains(page.Body.String(), "/static/js/analytics.js?v=") || !strings.Contains(page.Body.String(), "/static/css/analytics.css?v=") || strings.Contains(page.Body.String(), "/static/js/app.js") || !strings.Contains(page.Header().Get("Cache-Control"), "no-store") {
		t.Fatal("wrong analytics shell")
	}
	public, finish := setupPublicServer(t)
	defer finish()
	for _, r := range []*httptest.ResponseRecorder{get(t, h, "/"), get(t, public, "/?analytics=1")} {
		if strings.Contains(r.Body.String(), "analytics.js") || strings.Contains(r.Body.String(), "analytics.css") {
			t.Fatal("analytics bytes loaded outside signed-in report")
		}
	}
}

// A new link can contribute zero before creation. A legacy link can have
// unmeasured traffic, so its gap only affects reports containing that link.
func TestAnalyticsCoverageBelongsToSelection(t *testing.T) {
	db, _, s, done := setupTestDB(t)
	defer done()
	add := func(alias string) string {
		t.Helper()
		l, _, err := s.Create(models.CreateLinkRequest{CustomSlug: alias, URL: "https://target.example/"}, "owner")
		if err != nil {
			t.Fatal(err)
		}
		return l.ID
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	const d = database.DaySeconds
	today := time.Now().UTC().Truncate(24 * time.Hour).Unix()
	old := add("before")
	exec("UPDATE links SET created_at=?, click_count=15 WHERE id=?", today-61*d, old)
	exec("UPDATE link_measurement SET started_at=?,accounted=15 WHERE link_id=?", today-40*d, old)
	exec("INSERT INTO link_favorites VALUES(?,?)", old, "owner")
	exec("INSERT INTO link_daily_clicks VALUES(?,?,0,'',3),(?,?,0,'',6)", old, today-d, old, today-8*d)
	recent := add("recent")
	read := func(scope, id string) services.AnalyticsReport {
		t.Helper()
		r, err := s.Analytics(t.Context(), "owner", services.AnalyticsQuery{Scope: scope, LinkID: id, Days: 7})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	all := read("all", "")
	if len(all.Links) != 2 || all.FirstDay != today-40*d || *all.Daily[0] != 0 || *all.Daily[6] != 6 || *all.Daily[13] != 3 {
		t.Fatal("new link hid valid aggregate history")
	}
	// Simulate a click from an older writer while this writer is offline.
	exec("UPDATE links SET click_count=1,created_at=? WHERE id=?", today-5*d, recent)
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}
	if r := read("all", ""); r.FirstDay < today || r.Daily[13] != nil {
		t.Fatal("combined report covers a gap")
	}
	for _, r := range []services.AnalyticsReport{read("fav", ""), read("all", old)} {
		if r.FirstDay != today-40*d || len(r.Links) != 1 || r.Links[0].Lifetime != 15 || r.Links[0].Previous != 6 || r.Links[0].Clicks != 3 {
			t.Fatal("unrelated gap affected covered selection")
		}
	}
	if r := read("all", recent); r.Links[0].Lifetime != 1 || r.Links[0].Clicks != 0 || r.TodayClicks != 0 {
		t.Fatal("invented a day for earlier traffic")
	}
}

func TestAnalyticsRotateOnDestinationAndDisable(t *testing.T) {
	db, _, s, done := setupTestDB(t)
	defer done()
	v := []models.ABVariant{{Name: "A", Weight: 1, TargetURL: "https://target.example/one"}}
	l, _, err := s.Create(models.CreateLinkRequest{CustomSlug: "stages", URL: "https://target.example/", ABVariants: v}, "user")
	if err != nil {
		t.Fatal(err)
	}
	edit := func(v []models.ABVariant) {
		t.Helper()
		if _, err := s.Update(l.ID, models.UpdateLinkRequest{ABVariants: &v}, "user", false); err != nil {
			t.Fatal(err)
		}
	}
	visit := func() {
		t.Helper()
		_, _, err := s.Open(t.Context(), "", l.Slug, nil, func(x *models.Link) (string, string) {
			if len(x.ABVariants) == 0 {
				return x.TargetURL, ""
			}
			return x.ABVariants[0].TargetURL, x.ABVariants[0].Name
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	visit()
	v[0].TargetURL = "https://target.example/two"
	edit(v)
	visit()
	edit([]models.ABVariant{})
	visit()
	edit(v)
	visit()
	var n, distinct, current, unassigned int
	if err := db.QueryRow("SELECT sum(click_count),count(DISTINCT revision),max(revision),sum(CASE WHEN revision=0 THEN click_count ELSE 0 END) FROM link_daily_clicks").Scan(&n, &distinct, &current, &unassigned); err != nil {
		t.Fatal(err)
	}
	if n != 4 || distinct != 4 || current != 3 || unassigned != 1 {
		t.Fatalf("unexpected buckets %d %d %d %d", n, distinct, current, unassigned)
	}
	if err := db.Migrate(); err != nil {
		t.Fatal(err)
	}
	r, err := s.Analytics(t.Context(), "user", services.AnalyticsQuery{LinkID: l.ID, Days: 7})
	if err != nil {
		t.Fatal(err)
	}
	x := r.Links[0]
	if x.Lifetime != 4 || x.Breakdown.Active != 1 || x.Breakdown.Retired != 2 || len(x.Splits) != 1 || x.Splits[0].Revision != 3 {
		t.Fatal("wrong active or archived totals after disabling and resuming")
	}
}
