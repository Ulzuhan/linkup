package tests

import (
	"bytes"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Ulzuhan/linkup/internal/models"
)

func requirePrivate(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") ||
		rec.Header().Get("Referrer-Policy") != "no-referrer" ||
		rec.Header().Get("Set-Cookie") != "" {
		t.Errorf("link response must not be cached, set cookies or forward a referrer: %d", rec.Code)
	}
}

func TestPassiveRequestsLeaveLastClickForVisitor(t *testing.T) {
	router, links, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	one := 1
	link, _, err := links.Create(models.CreateLinkRequest{CustomSlug: "last-ticket", URL: "https://hidden.example/token?value=private", Title: "private-label", MaxClicks: &one}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		field, value string
		code         int
	}{
		{"Sec-Purpose", "prefetch", 204}, {"Sec-Purpose", "Prefetch;prerender", 204},
		{"Purpose", "preview", 204}, {"X-Moz", "prefetch", 204}, {"X-Purpose", "prefetch", 204},
		{"User-Agent", "Slackbot-LinkExpanding 1.0", 200},
		{"User-Agent", "TelegramBot (like TwitterBot)", 200},
		{"User-Agent", "facebookexternalhit/1.1", 200},
		{"User-Agent", "WhatsApp/2.24 A", 200},
		{"User-Agent", "Twitterbot/1.0", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Discordbot/2.0)", 200},
		{"User-Agent", "LinkedInBot/1.0", 200},
		{"User-Agent", "SkypeUriPreview/0.5", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Googlebot/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Googlebot-Image/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Bingbot/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; BingPreview/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Pinterestbot/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Redditbot/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; SnapchatURLPreview/1.0)", 200},
		{"User-Agent", "Mozilla/5.0 (compatible; Signalbot/1.0)", 200},
		{"User-Agent", "Client/1.0,Redditbot/2.0", 200},
		{"Sec-Purpose", "other (PREVIEW)", 204},
	} {
		for _, path := range []string{"/last-ticket?direct=true", "/preview/last-ticket", "/pin/last-ticket"} {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.Header.Set(tc.field, tc.value)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			requirePrivate(t, rec)
			if rec.Code != tc.code || rec.Header().Get("Location") != "" || rec.Body.Len() > 0 && tc.code == 204 {
				t.Errorf("%s %s unexpected response %d", path, tc.value, rec.Code)
			}
			for _, text := range []string{"hidden.example", "last-ticket", "private-label", "<script", "<a ", "http-equiv"} {
				if strings.Contains(rec.Body.String(), text) {
					t.Errorf("passive response exposed %q", text)
				}
			}
		}
	}
	head := func(path string, want int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodHead, path, nil)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		requirePrivate(t, rec)
		if rec.Code != want || rec.Body.Len() != 0 || rec.Header().Get("Location") != "" {
			t.Errorf("HEAD %s returned %d", path, rec.Code)
		}
	}
	head("/last-ticket", 200)
	head("/preview/last-ticket", 200)
	head("/not-a-link", 404)
	rec := get(t, router, "/preview/last-ticket")
	requirePrivate(t, rec)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "hidden.example") || strings.Contains(rec.Body.String(), "/token") || strings.Contains(rec.Body.String(), "private-label") {
		t.Fatal("limited preview must reveal only the host")
	}
	stored, err := links.GetByID(link.ID)
	if err != nil || stored.ClickCount != 0 || stored.LastClickedAt != nil {
		t.Fatal("preview changed the counter or time")
	}
	rec = get(t, router, "/last-ticket")
	if rec.Code != 302 || rec.Header().Get("Location") != link.TargetURL {
		t.Fatal("first actual visit failed")
	}
	requirePrivate(t, rec)
	head("/last-ticket", 410)
	for _, path := range []string{"/last-ticket", "/preview/last-ticket", "/pin/last-ticket"} {
		rec = get(t, router, path)
		requirePrivate(t, rec)
		if rec.Code != 410 || strings.Contains(rec.Body.String(), "hidden.example") {
			t.Errorf("ended %s returned %d or leaked a destination", path, rec.Code)
		}
	}
}

func TestPreviewSignalsAreNarrowAndLocalised(t *testing.T) {
	router, svc, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	link, _, err := svc.Create(models.CreateLinkRequest{CustomSlug: "article", URL: "https://site.example/read"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	for _, lang := range []string{"en", "es", "fr", "de"} {
		req := httptest.NewRequest("GET", "/article", nil)
		req.Header.Set("User-Agent", "Slackbot-LinkExpanding 1.0")
		req.Header.Set("Accept-Language", lang+"-XX,en;q=0.8")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Header().Get("Content-Language") != lang || !strings.Contains(rec.Body.String(), `lang="`+lang+`"`) {
			t.Errorf("missing card locale %s", lang)
		}
	}
	for _, ua := range []string{"", "Mozilla/5.0 (iPhone) WhatsApp/2.24", "WhatsApp/2.24", "ExampleRobotics/1.0", "NotTwitterbot/1.0", "NotGooglebot/2.1", "Pinterest/1.0"} {
		req := httptest.NewRequest("GET", "/article", nil)
		req.Header.Set("User-Agent", ua)
		if ua == "WhatsApp/2.24" {
			req.Header.Set("Sec-Fetch-User", "?1")
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != 302 || rec.Header().Get("Location") != link.TargetURL {
			t.Errorf("normal user agent %q was intercepted", ua)
		}
	}
}

func TestPrivatePINSurfacesAndAccessLog(t *testing.T) {
	router, svc, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	link, _, err := svc.Create(models.CreateLinkRequest{CustomSlug: "alias-test-only", URL: "https://hidden.example/read", PIN: "2468"}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	original := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(original)
	for _, path := range []string{"/alias-test-only", "/preview/alias-test-only", "/pin/alias-test-only"} {
		req := httptest.NewRequest("GET", path+"?source-marker=1", nil)
		req.Header.Set("User-Agent", "sample-agent-marker")
		req.Header.Set("Referer", "https://from.example/")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		requirePrivate(t, rec)
		if strings.Contains(rec.Body.String(), "hidden.example") {
			t.Fatal("protected destination exposed")
		}
	}
	for _, mode := range []string{"prefetch", "query", "body"} {
		req := pinPost(link.Slug, "2468")
		expected := 302
		switch mode {
		case "prefetch":
			req.Header.Set("Sec-Purpose", "prefetch")
			expected = 204
		case "query":
			req = httptest.NewRequest("POST", "/pin/"+link.Slug+"?pin=2468", nil)
			expected = 401
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		requirePrivate(t, rec)
		if rec.Code != expected {
			t.Errorf("%s response %d, want %d", mode, rec.Code, expected)
		}
	}
	stored, err := svc.GetByID(link.ID)
	if err != nil || stored.ClickCount != 1 {
		t.Fatal("PIN accounting failed")
	}
	log.SetOutput(original)
	if !strings.Contains(logs.String(), "/pin/{slug}") {
		t.Fatal("missing route pattern")
	}
	for _, marker := range []string{"alias-test-only", "source-marker", "sample-agent-marker", "from.example", "hidden.example", "pin=2468"} {
		if strings.Contains(logs.String(), marker) {
			t.Errorf("access log contained %q", marker)
		}
	}
}

func TestBrowserPINFinishesOnSameOrigin(t *testing.T) {
	router, svc, cleanup := setupPublicServerWithLinks(t)
	defer cleanup()
	one := 1
	link, _, err := svc.Create(models.CreateLinkRequest{CustomSlug: "pin-browser", PIN: "2468", URL: "https://site.example/docs?a=1&b=2#details", MaxClicks: &one}, "owner")
	if err != nil {
		t.Fatal(err)
	}
	form := get(t, router, "/pin/"+link.Slug)
	if !strings.Contains(form.Header().Get("Content-Security-Policy"), "form-action 'self'") ||
		!strings.Contains(form.Body.String(), `name="continue" value="browser"`) ||
		strings.Contains(form.Body.String(), "site.example") {
		t.Fatal("PIN form must stay on this origin and hide the target")
	}
	req := httptest.NewRequest(http.MethodPost, "/pin/"+link.Slug, strings.NewReader("pin=2468&continue=browser&lang=es"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	requirePrivate(t, rec)
	if rec.Code != 200 || rec.Header().Get("Location") != "" || rec.Header().Get("Content-Language") != "es" {
		t.Fatal("browser submitted a PIN across origins or lost its language")
	}
	html := rec.Body.String()
	for _, part := range []string{`content="0;url=https://site.example/docs?a=1&amp;b=2#details"`, `href="https://site.example/docs?a=1&amp;b=2#details"`, "Ir al destino"} {
		if !strings.Contains(html, part) {
			t.Fatalf("missing safe continuation %q", part)
		}
	}
	if strings.Contains(html, "2468") || strings.Contains(html, "<form") || strings.Contains(html, "<script") {
		t.Fatal("continuation must be independent of the form and JS")
	}
	if rec := get(t, router, "/"+link.Slug); rec.Code != 410 {
		t.Fatal("browser PIN did not spend the last click")
	}
}
