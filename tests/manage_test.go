package tests

import (
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"github.com/Ulzuhan/linkup/internal/models"
)

// A JSON request against the dev-mode server, which signs every request in
// as the same person.
func jsonReq(t *testing.T, h http.Handler, method, path, body string) (*httptest.ResponseRecorder, map[string]interface{}) {
	t.Helper()
	rr := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(rr, req)
	var out map[string]interface{}
	_ = json.Unmarshal(rr.Body.Bytes(), &out)
	return rr, out
}

func mustCreateLink(t *testing.T, h http.Handler, body string) map[string]interface{} {
	t.Helper()
	rr, out := jsonReq(t, h, http.MethodPost, "/api/links", body)
	if rr.Code != http.StatusCreated {
		t.Fatalf("create link: %d %s", rr.Code, rr.Body.String())
	}
	return out["link"].(map[string]interface{})
}

func mustCreateFolder(t *testing.T, h http.Handler, name string) string {
	t.Helper()
	rr, out := jsonReq(t, h, http.MethodPost, "/api/folders", `{"name":"`+name+`"}`)
	if rr.Code != http.StatusCreated {
		t.Fatalf("create folder: %d %s", rr.Code, rr.Body.String())
	}
	return out["id"].(string)
}

// Editing a link changes everything but its address: the destination is
// cleaned again, the folder moves, zero clears a budget or an expiry, and an
// empty PIN removes it.
func TestEditLinkEverythingButTheAddress(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	work := mustCreateFolder(t, h, "Work")
	link := mustCreateLink(t, h, `{"url":"https://example.com/a?utm_source=x&id=1","custom_slug":"edit-me","pin":"1234","max_clicks":10,"expires_in_hours":24}`)
	id := link["id"].(string)

	rr, out := jsonReq(t, h, http.MethodPatch, "/api/links/"+id,
		`{"target_url":"https://example.com/b?fbclid=zzz&page=2","title":"Renamed","folder_id":"`+work+`","tags":["x","y"],"redirect_type":301,"max_clicks":0,"expires_at":0,"pin":"","ios_url":"https://apps.apple.com/app/id1?utm_campaign=c"}`)
	if rr.Code != http.StatusOK {
		t.Fatalf("patch: %d %s", rr.Code, rr.Body.String())
	}
	if out["slug"] != "edit-me" {
		t.Errorf("slug changed to %v", out["slug"])
	}
	if out["target_url"] != "https://example.com/b?page=2" {
		t.Errorf("destination not cleaned: %v", out["target_url"])
	}
	if out["folder_id"] != work || out["title"] != "Renamed" || out["redirect_type"] != float64(301) {
		t.Errorf("fields not applied: %v", out)
	}
	if _, has := out["max_clicks"]; has {
		t.Errorf("click budget should be cleared by zero, got %v", out["max_clicks"])
	}
	if _, has := out["expires_at"]; has {
		t.Errorf("expiry should be cleared by zero, got %v", out["expires_at"])
	}
	if out["has_pin"] != false {
		t.Errorf("empty pin should remove the PIN")
	}
	if out["ios_url"] != "https://apps.apple.com/app/id1" {
		t.Errorf("iOS target not cleaned: %v", out["ios_url"])
	}

	// Moving out of the folder with "" and re-arming a PIN.
	rr, out = jsonReq(t, h, http.MethodPatch, "/api/links/"+id, `{"folder_id":"","pin":"9876","expires_in_hours":2}`)
	if rr.Code != http.StatusOK {
		t.Fatalf("second patch: %d %s", rr.Code, rr.Body.String())
	}
	if _, has := out["folder_id"]; has {
		t.Errorf("empty folder_id should leave the folder, got %v", out["folder_id"])
	}
	if out["has_pin"] != true || out["expires_at"] == nil {
		t.Errorf("PIN and expiry not re-armed: %v", out)
	}

	// The redirect type is validated, and a folder that does not exist is refused.
	if rr, _ := jsonReq(t, h, http.MethodPatch, "/api/links/"+id, `{"redirect_type":307}`); rr.Code != http.StatusBadRequest {
		t.Errorf("307 accepted: %d", rr.Code)
	}
	if rr, _ := jsonReq(t, h, http.MethodPatch, "/api/links/"+id, `{"folder_id":"no-such-folder"}`); rr.Code != http.StatusBadRequest {
		t.Errorf("unknown folder accepted: %d", rr.Code)
	}
}

// Deleting a folder keeps its links and sends them back to no folder;
// renaming keeps everything in place.
func TestFolderDeleteKeepsLinksAndRenameWorks(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	old := mustCreateFolder(t, h, "Old")
	link := mustCreateLink(t, h, `{"url":"https://example.com/in-folder","folder_id":"`+old+`"}`)
	id := link["id"].(string)
	if link["folder_id"] != old {
		t.Fatalf("link not in folder: %v", link["folder_id"])
	}

	if rr, out := jsonReq(t, h, http.MethodPatch, "/api/folders/"+old, `{"name":"Older","color":"#22c55e"}`); rr.Code != http.StatusOK || out["name"] != "Older" || out["color"] != "#22c55e" {
		t.Fatalf("rename: %d %s", rr.Code, rr.Body.String())
	}
	if rr, _ := jsonReq(t, h, http.MethodPatch, "/api/folders/"+old, `{"name":"   "}`); rr.Code != http.StatusBadRequest {
		t.Errorf("blank name accepted: %d", rr.Code)
	}

	if rr, _ := jsonReq(t, h, http.MethodDelete, "/api/folders/"+old, ""); rr.Code != http.StatusOK {
		t.Fatalf("delete folder: %d %s", rr.Code, rr.Body.String())
	}
	rr, out := jsonReq(t, h, http.MethodGet, "/api/links/"+id, "")
	if rr.Code != http.StatusOK {
		t.Fatalf("link gone with its folder: %d", rr.Code)
	}
	if _, has := out["folder_id"]; has {
		t.Errorf("link still points at the deleted folder: %v", out["folder_id"])
	}
	if rr, _ := jsonReq(t, h, http.MethodDelete, "/api/folders/"+old, ""); rr.Code != http.StatusBadRequest {
		t.Errorf("deleting twice should fail: %d", rr.Code)
	}
}

// The dashboard offers the controls: an Edit button per link, and rename and
// delete for the folder that is selected — and only then.
func TestDashboardShowsManagementControls(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	f := mustCreateFolder(t, h, "Shown")
	mustCreateLink(t, h, `{"url":"https://example.com/x","folder_id":"`+f+`"}`)

	all := get(t, h, "/").Body.String()
	if !strings.Contains(all, `class="btn btn-ghost btn-icon edit-link-btn"`) || !strings.Contains(all, `id="edit-modal"`) {
		t.Errorf("no edit control on the dashboard")
	}
	if strings.Contains(all, `id="delete-folder-btn"`) {
		t.Errorf("folder controls shown with no folder selected")
	}
	one := get(t, h, "/?folder="+f).Body.String()
	if !strings.Contains(one, `id="delete-folder-btn"`) || !strings.Contains(one, `id="rename-folder-btn"`) {
		t.Errorf("folder controls missing with a folder selected")
	}
	if strings.Contains(one, `style="`) {
		t.Errorf("inline style crept back in")
	}
}

// Browsers with scripts enabled request the collection separately. Window the
// HTML copy after filtering, leaving all entries reachable without JavaScript.
func TestDashboardFallbackPages(t *testing.T) {
	h, links, _, done := setupTestServer(t)
	defer done()
	folder := mustCreateFolder(t, h, "Studio")
	tag := "A+B & design"
	for i := 0; i < 55; i++ {
		req := models.CreateLinkRequest{URL: "https://example.org/p", CustomSlug: fmt.Sprintf("sample-%02d", i), FolderID: &folder, Tags: []string{tag}}
		if i == 53 {
			req.Tags = nil
		}
		if i == 54 {
			req.FolderID = nil
		}
		if _, _, err := links.Create(req, "dev-user-id"); err != nil {
			t.Fatal(err)
		}
	}
	first := "/?folder=" + folder + "&tag=" + url.QueryEscape(tag) + "&lang=es&success=old&extra=omit"
	path := first
	seen := map[string]bool{}
	names := regexp.MustCompile(`class="fc-name mono" href="/([^"]+)"`)
	for page, want := range []int{25, 25, 3} {
		body := get(t, h, path).Body.String()
		entries := names.FindAllStringSubmatch(body, -1)
		if len(entries) != want || !strings.Contains(body, `data-total="53"`) {
			t.Fatalf("page %d got %d links, want %d of 53", page+1, len(entries), want)
		}
		for _, entry := range entries {
			slug := entry[1]
			if seen[slug] || slug == "sample-53" || slug == "sample-54" {
				t.Fatalf("duplicate or unfiltered %s", slug)
			}
			seen[slug] = true
		}
		if !strings.Contains(body, `aria-label="Páginas de enlaces"`) {
			t.Error("missing localized navigation")
		}
		for rel, idx := range map[string]int{"next": page + 2, "prev": page} {
			match := regexp.MustCompile(`rel="` + rel + `" href="([^"]+)"`).FindStringSubmatch(body)
			if idx < 1 || idx > 3 {
				if match != nil {
					t.Errorf("unexpected %s on page %d", rel, page+1)
				}
				continue
			}
			if match == nil {
				t.Fatalf("page %d missing %s", page+1, rel)
			}
			u, err := url.Parse(html.UnescapeString(match[1]))
			if err != nil {
				t.Fatal(err)
			}
			q := u.Query()
			if u.IsAbs() || u.Path != "/" || u.Fragment != "links" || len(q) != 4 || q.Get("tag") != tag || q.Get("folder") != folder || q.Get("page") != fmt.Sprint(idx) || q.Get("lang") != "es" {
				t.Fatalf("wrong pagination link %s", u)
			}
			if rel == "next" {
				path = u.RequestURI()
			}
		}
	}
	if len(seen) != 53 {
		t.Fatalf("missing links: %d", len(seen))
	}
	for param, want := range map[string]string{"-5": "1 / 3", "no": "1 / 3", "99999": "3 / 3", "98765432101234567890": "1 / 3"} {
		if !strings.Contains(get(t, h, first+"&page="+param).Body.String(), want) {
			t.Errorf("page %s should yield %s", param, want)
		}
	}
	for lang, want := range map[string]string{"en": "Next", "fr": "Suivante", "de": "Weiter", "es": "Siguiente"} {
		if !strings.Contains(get(t, h, "/?lang="+lang).Body.String(), want+" →") {
			t.Errorf("missing %s", lang)
		}
	}
	_, out := jsonReq(t, h, "GET", "/api/links", "")
	if out["total"] != float64(55) {
		t.Error("the API must still cover the full workspace")
	}
}
