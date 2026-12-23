package tests

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
)

func postCSV(t *testing.T, h http.Handler, action, data string, fields map[string]string, want int) string {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	file, err := w.CreateFormFile("file", "fixture.csv")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = file.Write([]byte(data)); err != nil {
		t.Fatal(err)
	}
	for k, v := range fields {
		if err := w.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest("POST", "/api/links/bulk-import"+action, &buf)
	req.Header.Set("Content-Type", w.FormDataContentType())
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	if res.Code != want || !strings.Contains(res.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("CSV %s %d %.240s", action, res.Code, res.Body.String())
	}
	return res.Body.String()
}

func TestTransferPreviewRestrictionsAndUndo(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	folder := mustCreateFolder(t, h, "Inventario")
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://owner.example/private", CustomSlug: "claimed"}, "another"); err != nil {
		t.Fatal(err)
	}
	body := "\ufeffDestino;Alias;Título;Límite de clics;PIN;Estado\r\n" +
		"https://example.org?a=5&utm_source=remove;one;\"One; multilingual\";7;;activo\r\n" +
		"https://example.org?a=5;another;Dupe;;;\r\n" +
		"https://site.example/b;claimed;Taken;;;\r\n" +
		"https://site.example/c;bad-limit;Invalid;NaN;;\r\n" +
		"https://site.example/d;settings;System;;;\r\n" +
		"https://owner.example/private;pin-fixture;Protected;;fixture-value;pausado\r\n" +
		"https://site.example/skip;omit;Omit;;;\r\n" +
		"https://site.example/mark;mark;Star;;;\r\n" +
		"https://site.example/edit;edit;Edit;;;\r\n" +
		"https://site.example/last;remove-it;Undo;;;\r\n"
	opts := fmt.Sprintf(`{"folder":%q}`, folder)
	fields := map[string]string{"options": opts}
	text := postCSV(t, h, "/preview", body, fields, 200)
	var review services.CSVReview
	if json.Unmarshal([]byte(text), &review) != nil || review.Ready != 6 || len(review.Rows) != 10 || review.Rows[0].Removed != 1 || review.Rows[1].Reason != "inFile" || review.Rows[2].Reason != "taken" || review.Rows[3].Reason != "limit" || review.Rows[4].Reason != "alias" || !review.Rows[5].Paused || !review.Rows[5].Protected || strings.Contains(text, "fixture-value") || strings.Contains(text, "utm_source") {
		t.Fatalf("wrong review %s", text)
	}
	if v := library(t, h, ""); v.Total != 0 {
		t.Fatal("preview wrote data or showed another account")
	}
	fields["token"] = review.Token
	fields["skip"] = "[8]"
	postCSV(t, h, "/confirm", body+"\n", fields, 409)
	result := postCSV(t, h, "/confirm", body, fields, 200)
	if !strings.Contains(result, `"total_created":5`) || result != postCSV(t, h, "/confirm", body, fields, 200) {
		t.Fatal("confirmation was not idempotent")
	}
	if v := library(t, h, "scope="+folder); v.Total != 5 || v.Found != 5 {
		t.Fatalf("wrong folder result %d / %d", v.Total, v.Found)
	}
	if get(t, h, "/one").Code != 302 || get(t, h, "/omit").Code != 404 || get(t, h, "/pin-fixture").Code != 410 || get(t, h, "/bad-limit").Code != 404 {
		t.Fatal("invalid skip, PIN or budget handling")
	}
	pin, err := s.GetBySlugExact("", "pin-fixture")
	if err != nil || !services.VerifyPIN("fixture-value", pin.PinHash) {
		t.Fatal("PIN missing")
	}
	edited, _ := s.GetBySlugExact("", "edit")
	title := "Adjusted"
	if _, err := s.Update(edited.ID, models.UpdateLinkRequest{Title: &title}, "dev-user-id", false); err != nil {
		t.Fatal(err)
	}
	star, _ := s.GetBySlugExact("", "mark")
	v := library(t, h, "")
	batch(t, h, "", services.LibraryCommand{Action: "favorite", IDs: []string{star.ID}, Revision: v.Revision}, 200)
	if _, err := s.Resolve("", "remove-it"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		undo, _ := jsonReq(t, h, "POST", "/api/links/bulk-import/undo", fmt.Sprintf(`{"token":%q}`, review.Token))
		if undo.Code != 200 || !strings.Contains(undo.Body.String(), `"removed":2`) || !strings.Contains(undo.Body.String(), `"kept":3`) {
			t.Fatalf("undo %d %s", undo.Code, undo.Body.String())
		}
	}
	v = library(t, h, "")
	if v.Total != 3 || v.Favorites != 1 || v.Clicks != 1 || get(t, h, "/remove-it").Code != 404 {
		t.Fatal("undo erased clicks, edits, favorites or left a cached slug")
	}
	if text := postCSV(t, h, "/confirm", body, fields, 200); !strings.Contains(text, `"undone":true`) {
		t.Fatal("retry resurrected items")
	}
}

func TestTransferRoundTripAndPrivacy(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	cap := 4
	exp := time.Now().Add(time.Hour).Unix()
	req := models.CreateLinkRequest{URL: "https://shop.example/sale?utm_source=private&size=1", CustomSlug: "-sale", Title: "=formula", MaxClicks: &cap, ExpiresAt: &exp, RedirectType: 301, Tags: []string{"équipe"}, LocaleRouting: map[string]string{"es": "https://shop.example/es"}, ABVariants: []models.ABVariant{{Name: "A", TargetURL: "https://a.example", Weight: 1}, {Name: "B", TargetURL: "https://b.example", Weight: 1}}}
	if _, _, err := s.Create(req, "dev-user-id"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://private.example/", CustomSlug: "private-pin", PIN: "fake-value"}, "dev-user-id"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://other.example/", CustomSlug: "not-mine"}, "other"); err != nil {
		t.Fatal(err)
	}
	if get(t, h, "/-sale").Code != 301 {
		t.Fatal("no redirect")
	}
	for _, format := range []string{"", "portable", "stats"} {
		rec := get(t, h, "/api/links/export?scope=mine&format="+format)
		text := rec.Body.String()
		if rec.Code != 200 || strings.Contains(text, "private.example") || strings.Contains(text, "fake-value") || strings.Contains(text, "not-mine") || !strings.Contains(text, "'-sale") || strings.Contains(text, ",=formula") {
			t.Fatal("unsafe export")
		}
		rows, err := csv.NewReader(strings.NewReader(text)).ReadAll()
		if err != nil || len(rows) != 3 {
			t.Fatalf("export format %s %v", format, err)
		}
		if format == "stats" {
			if strings.Contains(text, "example") || strings.Contains(text, "formula") {
				t.Fatal("stats disclosed target or title")
			}
			continue
		}
		if format == "portable" && strings.Contains(text, "utm_source") {
			t.Fatal("tracking field in portable export")
		}
		h2, s2, _, done2 := setupTestServer(t)
		defer done2()
		result := postCSV(t, h2, "", text, nil, 200)
		if !strings.Contains(result, "pinMissing") || !strings.Contains(result, `"total_created":1`) {
			t.Fatalf("invalid round trip %s", result)
		}
		link, err := s2.GetBySlugExact("", "-sale")
		if err != nil || link.Title != "=formula" || link.ClickCount != 0 || link.MaxClicks == nil || *link.MaxClicks != 3 || link.ExpiresAt == nil || *link.ExpiresAt != exp || link.RedirectType != 301 || link.LocaleRouting["es"] != req.LocaleRouting["es"] || len(link.ABVariants) != 2 || len(link.Tags) != 1 || link.ABVariants[0].ClickCount+link.ABVariants[1].ClickCount != 0 {
			t.Fatalf("lost limits or routes for %s", format)
		}
	}
}

func TestTransferStaleAndConcurrentConfirmation(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	svc := services.NewCSVService(s)
	ctx := t.Context()
	opts := services.CSVOptions{}
	data := []byte("URL,Slug\nhttps://example.org/a,claimed-after\nhttps://example.org/b,\n")
	review, err := svc.PreviewCSV(ctx, data, "owner", opts)
	if err != nil || review.Ready != 2 {
		t.Fatal(err)
	}
	if _, err := svc.ConfirmCSV(ctx, data, "other", opts, review.Token, nil); !errors.Is(err, services.ErrCSVChanged) {
		t.Fatal("accepted another account")
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://another.example", CustomSlug: "claimed-after"}, "other"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ConfirmCSV(ctx, data, "owner", opts, review.Token, nil); !errors.Is(err, services.ErrCSVChanged) {
		t.Fatal("partial commit of stale batch")
	}
	if links, err := s.ListByUser("owner", false); err != nil || len(links) != 0 {
		t.Fatal("unexpected writes")
	}
	data = []byte("long address\tTitel\nhttps://example.net/a\tEins\nhttps://example.net/b\tZwei")
	opts.Columns = map[string]int{"target_url": 0}
	review, err = svc.PreviewCSV(ctx, data, "dev-user-id", opts)
	if err != nil || review.Ready != 2 {
		t.Fatal("manual mapping")
	}
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			r, err := svc.ConfirmCSV(ctx, data, "dev-user-id", opts, review.Token, nil)
			if !errors.Is(err, services.ErrCSVBusy) && (err != nil || r.TotalCreated != 2) {
				t.Errorf("unexpected retry result %v %v", r, err)
			}
		})
	}
	wg.Wait()
	if got := library(t, h, "").Total; got != 2 {
		t.Fatalf("retry created %d", got)
	}
	if _, err := svc.UndoCSV(ctx, "other", review.Token); !errors.Is(err, services.ErrCSVChanged) {
		t.Fatal("undid another account")
	}
}

func TestTransferInvalidInput(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	for _, data := range []string{"", "url\n", "url,pin,pin\nhttps://site.example,1,2", "url\n\"unclosed", "url\n\x00"} {
		postCSV(t, h, "/preview", data, nil, 400)
	}
	postCSV(t, h, "/preview", "url,pin\nhttps://site.example,1234", map[string]string{"options": `{"columns":{"pin":-1}}`}, 400)
	postCSV(t, h, "/preview", "url\nhttps://site.example", map[string]string{"options": `{"folder":"another-folder"}`}, 400)
	postCSV(t, h, "/preview", strings.Repeat("a", services.MaxCSVBytes+1), nil, 413)
	postCSV(t, h, "/preview", "url\n"+strings.Repeat("https://sample.example\n", 10001), nil, 400)
	postCSV(t, h, "", "url,slug,max_clicks\nhttps://example.org/b,cap,0\nhttps://example.org/c,bad,-1\nhttps://example.org/d,short\nhttps://example.org/e,long,1,extra", nil, 200)
	if items, err := s.ListByUser("dev-user-id", false); err != nil || len(items) != 0 {
		t.Fatal("unexpected active unrestricted links")
	}
}

func TestSpreadsheetEscapingIncludesWideOperators(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	for i, title := range []string{"＝1", "＋1", "－1", "＠table", "\ufeff=1"} {
		if _, _, err := s.Create(models.CreateLinkRequest{URL: fmt.Sprintf("https://example.test/%d", i), Title: title}, "dev-user-id"); err != nil {
			t.Fatal(err)
		}
	}
	rec := get(t, h, "/api/links/export?format=portable")
	rows, err := csv.NewReader(rec.Body).ReadAll()
	if err != nil || len(rows) != 6 {
		t.Fatal("unexpected export")
	}
	for _, row := range rows[1:] {
		if !strings.HasPrefix(row[2], "'") {
			t.Fatal("unescaped title")
		}
	}
}

func TestTabularTransferPreservesEmptyCells(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	data := "url\tslug\ttitle\tpin\tmax_clicks\nhttps://site.example/guide\t\t\"A\t\"\"guide\"\"\n" + strings.Repeat("\t", 80) + "end\"\t\t5\n"
	body := postCSV(t, h, "/preview", data, nil, 200)
	var res services.CSVReview
	if err := json.Unmarshal([]byte(body), &res); err != nil || res.Ready != 1 || res.Rows[0].Remaining == nil || *res.Rows[0].Remaining != 5 || res.Rows[0].Protected || res.Rows[0].Slug != "" {
		t.Fatal("consecutive tabs moved a value")
	}
	postCSV(t, h, "/preview", "url,title\nhttps://site.example/guide,"+strings.Repeat(",", 100000), nil, 400)
}

func TestTransferTitlesRoundTrip(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	titles := []string{
		"- Ruta de invierno", "'- Ruta de invierno", "''- Nota",
		strings.Repeat("a", 1024), "-" + strings.Repeat("a", 1023),
		"'" + "-" + strings.Repeat("é", 511), "＝" + strings.Repeat("界", 340) + "!",
		"¡viaje, \"café\"!", "'=1", "=1", "línea uno\nlínea dos",
		"línea uno\r\nlínea \"dos\"", "delimitador\rinterior", "\ufeff＋1",
		"", "+viaje", "@grupo", "＠prueba", "－cuenta", "a\r" + strings.Repeat("&", 1022),
	}
	want := make(map[string]string)
	for i, title := range titles {
		slug := fmt.Sprintf("ruta%d", i)
		req := models.CreateLinkRequest{URL: "https://example.test/" + slug, CustomSlug: slug, Title: title}
		created, _, err := s.Create(req, "dev-user-id")
		if err != nil {
			t.Fatal(err)
		}
		if title == "" {
			// Creation defaults to the slug. An edit can clear that title.
			if _, err := s.Update(created.ID, models.UpdateLinkRequest{Title: &title}, "dev-user-id", false); err != nil {
				t.Fatal(err)
			}
		}
		want[slug] = title
	}
	for _, format := range []string{"portable", ""} {
		t.Run("format="+format, func(t *testing.T) {
			file := get(t, h, "/api/links/export?scope=mine&format="+format)
			if file.Code != 200 {
				t.Fatal(file.Code)
			}
			data := file.Body.String()
			rows, err := csv.NewReader(strings.NewReader(data)).ReadAll()
			if err != nil || len(rows) != len(titles)+1 || rows[0][len(rows[0])-1] != "linkup_title_encoding" {
				t.Fatal("missing title encoding")
			}
			column := 2
			if format == "" {
				column = 5
			}
			for _, row := range rows[1:] {
				if strings.HasPrefix(row[column], "-") || strings.HasPrefix(row[column], "=") {
					t.Fatal("spreadsheet protection missing")
				}
			}
			h2, s2, _, done2 := setupTestServer(t)
			defer done2()
			var review services.CSVReview
			if err := json.Unmarshal([]byte(postCSV(t, h2, "/preview", data, nil, 200)), &review); err != nil || review.Ready != len(titles) || len(review.Rows) != len(titles) {
				t.Fatalf("review %v, %d/%d ready", err, review.Ready, len(titles))
			}
			for _, row := range review.Rows {
				if row.Title != want[row.Slug] {
					t.Errorf("preview changed title of %s", row.Slug)
				}
			}
			postCSV(t, h2, "/confirm", data, map[string]string{"token": review.Token}, 200)
			for slug, title := range want {
				after, err := s2.GetBySlugExact("", slug)
				if err != nil || after == nil || after.Title != title {
					t.Errorf("import changed title of %s (%d bytes), %v", slug, len(title), err)
				}
			}
		})
	}
}

func TestTransferUnmarkedBlankTitleUsesSlug(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	for i, fields := range []struct{ header, row string }{
		{",title", ","},
		{",title,linkup_title_encoding", ",,"},
		{",linkup_title_encoding", ",text"},
	} {
		slug := fmt.Sprintf("blank%d", i)
		data := "url,slug" + fields.header + "\nhttps://example.test/" + slug + "," + slug + fields.row
		var review services.CSVReview
		if err := json.Unmarshal([]byte(postCSV(t, h, "/preview", data, nil, 200)), &review); err != nil || review.Ready != 1 {
			t.Fatalf("preview %d, %v", i, err)
		}
		postCSV(t, h, "/confirm", data, map[string]string{"token": review.Token}, 200)
		got, err := s.GetBySlugExact("", slug)
		if err != nil || got == nil || got.Title != slug {
			t.Errorf("legacy or missing title %d, %v", i, err)
		}
	}
}

func TestTransferLegacyTitleAndInvalidEncoding(t *testing.T) {
	h, _, _, done := setupTestServer(t)
	defer done()
	for _, tc := range []struct{ input, title, reason string }{
		{"title\nhttps://example.test/a,'-" + strings.Repeat("a", 1023), "-" + strings.Repeat("a", 1023), ""},
		{"title\nhttps://example.test/a,'normal", "'normal", ""},
		{"title,linkup_title_encoding\nhttps://example.test/a,'-nota,text", "'-nota", ""},
		{"title,linkup_title_encoding\nhttps://example.test/a,'-nota,apostrophe", "-nota", ""},
		{"title,linkup_title_encoding\nhttps://example.test/a,'-" + strings.Repeat("a", 1024) + ",apostrophe", "", "title"},
		{"title,linkup_title_encoding\nhttps://example.test/a,nada,apostrophe", "", "title"},
		{"title,linkup_title_encoding\nhttps://example.test/a,nada,json", "", "title"},
		{"title,linkup_title_encoding\nhttps://example.test/a,\"\"\"a\\u0000b\"\"\",json", "", "title"},
		{"title,linkup_title_encoding\nhttps://example.test/a,nada,unknown", "", "title"},
	} {
		var r services.CSVReview
		text := postCSV(t, h, "/preview", "url,"+tc.input, nil, 200)
		if err := json.Unmarshal([]byte(text), &r); err != nil || len(r.Rows) != 1 || r.Rows[0].Title != tc.title || r.Rows[0].Reason != tc.reason {
			t.Fatalf("unexpected review %.160s", text)
		}
	}
	var r services.CSVReview
	data := "url,title,linkup_title_encoding,alternate\nhttps://example.test/a,'-test,apostrophe,chosen"
	text := postCSV(t, h, "/preview", data, map[string]string{"options": `{"columns":{"title":3}}`}, 200)
	if err := json.Unmarshal([]byte(text), &r); err != nil || r.Ready != 1 || r.Rows[0].Title != "chosen" {
		t.Fatal("the export marker followed a remapped column")
	}
}

func TestProtectedRouteDownloadIsExplicitAndOwnerBound(t *testing.T) {
	h, s, _, done := setupTestServer(t)
	defer done()
	l := models.CreateLinkRequest{
		URL: "https://vault.example/base?utm_source=private", CustomSlug: "member-pass", PIN: "only-for-test", Title: "hidden-title", Tags: []string{"hidden-tags"},
		LocaleRouting: map[string]string{"fr": "https://vault.example/lang"},
		ABVariants:    []models.ABVariant{{Name: "X", TargetURL: "https://vault.example/a", Weight: 1}, {Name: "Y", TargetURL: "https://vault.example/b", Weight: 1}},
	}
	if _, _, err := s.Create(l, "dev-user-id"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Create(models.CreateLinkRequest{URL: "https://other.example", PIN: "other-fake", CustomSlug: "another-owner"}, "other"); err != nil {
		t.Fatal(err)
	}
	download := func(query string, owners ...string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/links/export?"+query, nil)
		for _, owner := range owners {
			r.Header.Add("X-LinkUp-Protected-Owner", owner)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	name := "dev-user-id"
	mine := "scope=mine&format=portable"
	for _, q := range []string{"scope=mine", mine, mine + "&include=1", "scope=mine&format=stats"} {
		rec := download(q)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), "member-pass") || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
			t.Fatalf("download %s: %d", q, rec.Code)
		}
		for _, secret := range []string{"vault.example", "hidden-title", "hidden-tags", "only-for-test", "another-owner", "other.example"} {
			if strings.Contains(rec.Body.String(), secret) {
				t.Fatal("leak in default download", q, secret)
			}
		}
	}
	for _, rec := range []*httptest.ResponseRecorder{download(mine, "other"), download(mine, name, name), download("format=portable", name), download("scope=mine", name), download("scope=mine&format=stats", name)} {
		if rec.Code != 403 || strings.Contains(rec.Body.String(), "vault.example") {
			t.Fatal("unsafe opt-in")
		}
	}
	rec := download(mine, name)
	data := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(data, "vault.example/base") || !strings.Contains(data, "vault.example/lang") || !strings.Contains(data, "vault.example/a") || !strings.Contains(data, "hidden-title") || !strings.Contains(data, "hidden-tags") || strings.Contains(data, "only-for-test") || strings.Contains(data, "other.example") || strings.Contains(data, "another-owner") {
		t.Fatal("unexpected migration contents")
	}
	if strings.Contains(download(mine).Body.String(), "vault.example") {
		t.Fatal("opt-in was persisted")
	}
}
