package tests

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func library(t *testing.T, h http.Handler, query string) services.LibraryView {
	t.Helper()
	res := get(t, h, "/api/library?"+query)
	var v services.LibraryView
	if res.Code != 200 || !strings.Contains(res.Header().Get("Cache-Control"), "no-store") || json.Unmarshal(res.Body.Bytes(), &v) != nil {
		t.Fatalf("reading library %d %s", res.Code, res.Body.String())
	}
	return v
}

func batch(t *testing.T, h http.Handler, q string, cmd services.LibraryCommand, want int) services.LibraryResult {
	t.Helper()
	data, _ := json.Marshal(cmd)
	res, _ := jsonReq(t, h, "POST", "/api/library/batch?"+q, string(data))
	var result services.LibraryResult
	if res.Code != want || json.Unmarshal(res.Body.Bytes(), &result) != nil {
		t.Fatalf("command %s got %d want %d %s", cmd.Action, res.Code, want, res.Body.String())
	}
	return result
}

func TestLibraryPagingSearchAndLimits(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	f := mustCreateFolder(t, h, "Diseño")
	for i := 0; i < 104; i++ {
		req := models.CreateLinkRequest{URL: "https://target.example/a?utm_source=private", Title: fmt.Sprintf("Straße %03d", i), CustomSlug: fmt.Sprintf("item-%03d", i)}
		if i%2 == 0 {
			req.FolderID = &f
			req.Tags = []string{"Équipe"}
		}
		if _, _, err := s.Create(req, "dev-user-id"); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://private.example", Title: "Other"}, "someone-else"); err != nil {
		t.Fatal(err)
	}
	first := library(t, h, "sort=az")
	last := library(t, h, "size=100&page=1000&sort=az")
	if first.Total != 104 || first.Found != 104 || first.Size != 25 || first.Items[0].Slug != "item-000" || last.Page != 2 || len(last.Items) != 4 || last.Items[3].Slug != "item-103" || last.Revision != first.Revision {
		t.Fatalf("incorrect pages or unstable selection")
	}
	q := "q=" + url.QueryEscape("strasse #equipe diseno target.example")
	page := library(t, h, q+"&size=50")
	if page.Found != 52 || len(page.Items) != 50 || page.Folders[0].Count != 52 || page.Folders[1].Count != 52 {
		t.Fatal("search, folder totals or page size")
	}
	if library(t, h, "q=%25").Found != 0 || library(t, h, "scope=0").Found != 52 || library(t, h, "q=utm_source").Found != 0 {
		t.Fatal("wildcard, folder or tracking data leaked into search")
	}
	if body := get(t, h, "/api/library").Body.String(); strings.Contains(body, "utm_source") || strings.Contains(body, "private.example") {
		t.Fatal("non-display information exposed")
	}
	if _, out := jsonReq(t, h, "GET", "/api/links", ""); out["total"] != float64(105) {
		t.Fatal("legacy operator API must still include all owners")
	}
	for _, q := range []string{"state=wat", "sort=bad", "extra=invalid", "q=" + strings.Repeat("a", 161)} {
		if get(t, h, "/api/library?"+q).Code != 400 {
			t.Errorf("accepted %s", q)
		}
	}
	result := batch(t, h, q, services.LibraryCommand{Action: "pause", All: true, Except: []string{page.Items[0].ID}, Revision: page.Revision}, 200)
	if result.Changed != 51 || library(t, h, "state=paused").Found != 51 {
		t.Fatal("cross-page selection leaked")
	}
	batch(t, h, "", services.LibraryCommand{Action: "undo", Undo: result.Undo}, 200)
	if library(t, h, "state=active").Found != 104 {
		t.Fatal("did not restore exact membership")
	}
}

func TestLibraryBatchPreservesClicksAndEligibility(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	f := mustCreateFolder(t, h, "Studio")
	link := mustCreateLink(t, h, `{"url":"https://example.com/start","custom_slug":"printed","max_clicks":3,"ab_variants":[{"name":"A","weight":100,"target_url":"https://example.com/a"}]}`)
	id := link["id"].(string)
	still := mustCreateLink(t, h, `{"url":"https://example.com/b","custom_slug":"other"}`)
	dead := mustCreateLink(t, h, fmt.Sprintf(`{"url":"https://example.com/past","expires_at":%d}`, time.Now().Unix()-10))
	for _, m := range []map[string]any{still, dead} {
		jsonReq(t, h, "PATCH", "/api/links/"+m["id"].(string), `{"is_active":false}`)
	}
	before := library(t, h, "")
	if before.Resumable != 1 || before.Counts["paused"] != 2 {
		t.Fatal("invalid eligibility")
	}
	if get(t, h, "/printed").Code != 302 {
		t.Fatal("printed link failed")
	}
	cmd := services.LibraryCommand{Action: "pause", All: true, Revision: before.Revision}
	paused := batch(t, h, "", cmd, 200)
	if paused.Changed != 1 || get(t, h, "/printed").Code != 410 {
		t.Fatal("pause did not evict cached redirect")
	}
	batch(t, h, "", cmd, 409)
	back := services.LibraryCommand{Action: "undo", Undo: paused.Undo}
	batch(t, h, "", back, 200)
	batch(t, h, "", back, 409)
	resumed := batch(t, h, "", services.LibraryCommand{Action: "resume", All: true, Revision: library(t, h, "").Revision}, 200)
	if resumed.Changed != 1 || library(t, h, "state=paused").Found != 1 {
		t.Fatal("revived closed link")
	}
	move := batch(t, h, "", services.LibraryCommand{Action: "move", All: true, Folder: f, Revision: library(t, h, "").Revision}, 200)
	if get(t, h, "/printed").Code != 302 || library(t, h, "scope="+f).Found != 3 {
		t.Fatal("move failed")
	}
	batch(t, h, "", services.LibraryCommand{Action: "undo", Undo: move.Undo}, 200)
	now, err := s.GetByID(id)
	if err != nil || now.FolderID != nil || now.ClickCount != 2 || now.LastClickedAt == nil || now.ABVariants[0].ClickCount != 2 || now.CreatedBy != "dev-user-id" || now.Slug != "printed" {
		t.Fatal("lost link or click history")
	}
	stale := library(t, h, "")
	if get(t, h, "/printed").Code != 302 || get(t, h, "/printed").Code != 410 {
		t.Fatal("budget")
	}
	batch(t, h, "", services.LibraryCommand{Action: "pause", All: true, Revision: stale.Revision}, 409)
	if library(t, h, "extra=cap&state=spent").Clicks != 3 {
		t.Fatal("final click missing")
	}
}

func TestLibraryOIDCSubjectsAndKeys(t *testing.T) {
	f := newOIDCKeyFixture(t)
	f.groups = []string{"linkup"}
	a, b := f.login("alice"), f.login("bob")
	ka, kb := f.newKey(a), f.newKey(b)
	one, two := f.newLink(ka.Secret, "one"), f.newLink(kb.Secret, "two")
	const endpoint = "/api/library"
	if f.call("GET", endpoint, "", nil, nil).Code != 401 {
		t.Fatal("public library")
	}
	read := func(key string, cookie *http.Cookie) services.LibraryView {
		var v services.LibraryView
		t.Helper()
		out := f.call("GET", endpoint, key, cookie, nil)
		if out.Code != 200 || json.Unmarshal(out.Body.Bytes(), &v) != nil || v.Total != 1 {
			t.Fatal("library ownership")
		}
		return v
	}
	av, bv := read("", a), read(kb.Secret, nil)
	if av.Items[0].ID != one.ID || bv.Items[0].ID != two.ID {
		t.Fatal("owner mismatch")
	}
	call := func(cookie *http.Cookie, cmd services.LibraryCommand, want int) services.LibraryResult {
		t.Helper()
		response := f.call("POST", endpoint+"/batch", "", cookie, cmd)
		var result services.LibraryResult
		if response.Code != want || json.Unmarshal(response.Body.Bytes(), &result) != nil {
			t.Fatalf("unexpected response %d %s", response.Code, response.Body.String())
		}
		return result
	}
	call(a, services.LibraryCommand{Action: "pause", IDs: []string{one.ID, two.ID}, Revision: av.Revision}, 409)
	call(a, services.LibraryCommand{Action: "move", All: true, Folder: "invalid", Revision: av.Revision}, 409)
	call(a, services.LibraryCommand{Action: "delete", All: true, Revision: av.Revision}, 400)
	r := call(a, services.LibraryCommand{Action: "favorite", IDs: []string{one.ID}, Revision: av.Revision}, 200)
	if r.Undo == "" || read(ka.Secret, nil).Favorites != 1 || read("", b).Favorites != 0 {
		t.Fatal("incorrect stars")
	}
	call(b, services.LibraryCommand{Action: "undo", Undo: r.Undo}, 409)
	if f.call("DELETE", "/api/links/"+one.ID, "", a, nil).Code != 200 {
		t.Fatal("delete failed")
	}
	var count int
	if f.db.QueryRow("SELECT COUNT(*) FROM link_favorites").Scan(&count) != nil || count != 0 {
		t.Fatal("orphan star")
	}
}

func TestLibrarySelectionAndFieldGuards(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	a := mustCreateFolder(t, h, "First")
	b := mustCreateFolder(t, h, "Second")
	row := mustCreateLink(t, h, `{"url":"https://example.org/f","custom_slug":"source","tags":["Docs"],"pin":"1234","expires_in_hours":24,"folder_id":"`+a+`"}`)
	id := row["id"].(string)
	if initial := library(t, h, "scope="+a+"&extra=soon&q=%23docs"); initial.Found != 1 || !initial.Items[0].HasPIN || initial.Items[0].PinHash != "" {
		t.Fatal("protected page filter")
	}
	if library(t, h, "extra=never").Found != 0 || library(t, h, "extra=zero").Found != 1 {
		t.Fatal("secondary filters")
	}
	view := library(t, h, "")
	for _, bad := range []services.LibraryCommand{
		{Action: "pause"}, {Action: "pause", IDs: []string{id, id}},
		{Action: "resume", IDs: []string{id}, All: true}, {Action: "favorite", All: true},
		{Action: "pause", IDs: []string{id}, Except: []string{id}},
	} {
		bad.Revision = view.Revision
		batch(t, h, "", bad, 400)
	}
	resp, _ := jsonReq(t, h, "POST", "/api/library/batch", `{"action":"pause","all":true,"owner":"other"}`)
	if resp.Code != 400 {
		t.Error("unknown fields accepted")
	}
	batch(t, h, "scope=missing", services.LibraryCommand{Action: "move", Folder: b, All: true, Revision: view.Revision}, 409)
	move := batch(t, h, "", services.LibraryCommand{Action: "move", Folder: b, All: true, Revision: view.Revision}, 200)
	res, _ := jsonReq(t, h, "DELETE", "/api/folders/"+a, "")
	if res.Code != 200 {
		t.Fatal("delete original folder")
	}
	batch(t, h, "", services.LibraryCommand{Action: "undo", Undo: move.Undo}, 409)
	current, err := s.GetByID(id)
	if err != nil || current.FolderID == nil || *current.FolderID != b || !current.HasPIN || current.PinHash == "" || !current.IsActive {
		t.Fatal("restored a deleted folder or changed standing protections")
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://example.org/x", FolderID: &b}, "other-subject"); err == nil {
		t.Fatal("attached link to someone else's folder")
	}
}

func TestLibraryCurrentAccountCSV(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	for _, owner := range []string{"dev-user-id", "another-user"} {
		if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://example.org/export", CustomSlug: owner}, owner); err != nil {
			t.Fatal(err)
		}
	}
	own := get(t, h, "/api/links/export?scope=mine")
	legacy := get(t, h, "/api/links/export")
	if own.Code != 200 || !strings.Contains(own.Body.String(), "dev-user-id") || strings.Contains(own.Body.String(), "another-user") || !strings.Contains(legacy.Body.String(), "another-user") {
		t.Fatal("private export or legacy operator export changed scope")
	}
}
