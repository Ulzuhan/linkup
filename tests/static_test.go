package tests

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/web"
)

// The regression test for the 404 that shipped.
//
// StaticFS hangs off a sub-FS already rooted at "static", so mounting it without
// StripPrefix made the FileServer look for static/css/app.css INSIDE static/ and
// answer 404 to every stylesheet and script. The service ran, the health check
// passed and the dashboard rendered — unstyled. Nothing failed loudly, which is
// why it reached production.
//
// It is tested through the real router, not against the handler on its own: the
// bug was in how the handler is MOUNTED, and a test of the handler alone would
// have passed while the site was still unstyled.

func TestStaticAssetsAreServed(t *testing.T) {
	router, _, _, cleanup := setupTestServer(t)
	defer cleanup()

	cases := []struct {
		path        string
		contentType string
	}{
		{"/static/css/app.css", "text/css"},
		{"/static/js/app.js", "javascript"},
		{"/static/fonts/inter.woff2", "font"},
	}

	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))

			if rec.Code != http.StatusOK {
				t.Fatalf("got %d, want 200 — the site is being served without styles", rec.Code)
			}
			if got := rec.Header().Get("Content-Type"); !strings.Contains(got, tc.contentType) {
				t.Errorf("Content-Type %q does not contain %q", got, tc.contentType)
			}
			if rec.Body.Len() == 0 {
				t.Error("a 200 with an empty body is not a served asset")
			}
		})
	}
}

// Nothing in what the browser loads may reach outside this origin. It is the
// product's central promise and it broke twice in the same file: fonts from
// Google in the first line of the stylesheet, and the QR image fetched from a
// third party with the short URL inside the query string.
func TestServedAssetsCallNobody(t *testing.T) {
	router, _, _, cleanup := setupTestServer(t)
	defer cleanup()

	forbidden := []string{"fonts.googleapis.com", "fonts.gstatic.com", "api.qrserver.com", "cdn.", "unpkg.com"}

	for _, path := range []string{"/static/css/app.css", "/static/js/app.js"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		body := rec.Body.String()

		for _, host := range forbidden {
			// The stylesheet and the script explain in comments why these are
			// gone, so only actual URLs count.
			if strings.Contains(body, "https://"+host) || strings.Contains(body, "//"+host+"/") {
				t.Errorf("%s still reaches %s from the visitor's browser", path, host)
			}
		}
	}
}

func TestSecurityHeadersTravelWithTheApplication(t *testing.T) {
	router, _, _, cleanup := setupTestServer(t)
	defer cleanup()

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))

	esperadas := map[string]string{
		"Content-Security-Policy": "default-src 'self'",
		"X-Content-Type-Options":  "nosniff",
		"X-Frame-Options":         "DENY",
		"Referrer-Policy":         "strict-origin-when-cross-origin",
		"Permissions-Policy":      "camera=()",
	}
	for header, fragmento := range esperadas {
		if got := rec.Header().Get(header); !strings.Contains(got, fragmento) {
			t.Errorf("%s = %q, should contain %q", header, got, fragmento)
		}
	}

	// Obsolete, ignored by current browsers, and actively harmful in the ones
	// that honoured it. CSP does this job now.
	if rec.Header().Get("X-XSS-Protection") != "" {
		t.Error("X-XSS-Protection should be gone")
	}
}

// Las páginas públicas —vista previa, PIN, error— comparten el layout con el
// panel, así que reciben `User` aunque no lo usen para decidir nada: sin él, el
// layout no puede pintar la cabecera y quien está dentro ve un botón de
// «entrar», como si la sesión se hubiera caído. Pasó con la vista previa el
// 02-09.
func TestPaginasPublicasRecibenCabecera(t *testing.T) {
	router, links, _, cleanup := setupTestServer(t)
	defer cleanup()

	if _, _, err := links.Create(models.CreateLinkRequest{
		URL:        "https://example.com/publico",
		CustomSlug: "cabecera",
	}, "ana"); err != nil {
		t.Fatalf("no se pudo crear el enlace: %v", err)
	}

	for _, path := range []string{"/preview/cabecera", "/no-existe-en-absoluto"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))

		cuerpo := rec.Body.String()
		if cuerpo == "" {
			t.Errorf("%s no devolvió cuerpo: el layout se rompió al pintar", path)
			continue
		}
		// La marca del layout: si está, la plantilla se renderizó entera.
		if !strings.Contains(cuerpo, "</html>") {
			t.Errorf("%s se cortó a medias, que es lo que pasa cuando falta un dato del layout", path)
		}
	}
}

// The proxy is optional. Compression must work at the origin without
// changing cache semantics, byte ranges, or personalised responses.
func TestStaticGzipNegotiation(t *testing.T) {
	router, _, _, cleanup := setupTestServer(t)
	defer cleanup()
	request := func(method, path, encoding, byteRange string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Accept-Encoding", encoding)
		if byteRange != "" {
			req.Header.Set("Range", byteRange)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	for _, name := range []string{"css/app.css", "css/linkup.css", "js/app.js", "favicon.svg"} {
		t.Run(name, func(t *testing.T) {
			path := "/static/" + name + "?v=" + web.AssetVersion()
			raw := request(http.MethodGet, path, "identity", "")
			gz := request(http.MethodGet, path, "br, gzip;q=0.8, deflate", "")
			if raw.Code != 200 || gz.Code != 200 || gz.Header().Get("Content-Encoding") != "gzip" || gz.Body.Len() >= raw.Body.Len() {
				t.Fatalf("raw %d (%d), gzip %d (%d)", raw.Code, raw.Body.Len(), gz.Code, gz.Body.Len())
			}
			for _, rep := range []*httptest.ResponseRecorder{raw, gz} {
				h := rep.Header()
				if !strings.Contains(strings.Join(h.Values("Vary"), ","), "Accept-Encoding") || !strings.Contains(h.Get("Cache-Control"), "immutable") || h.Get("Content-Type") == "" || h.Get("Content-Type") != raw.Header().Get("Content-Type") || h.Get("Content-Length") != strconv.Itoa(rep.Body.Len()) {
					t.Fatalf("unexpected headers %v", h)
				}
			}
			head := request(http.MethodHead, path, "GZip", "")
			if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Encoding") != "gzip" || head.Header().Get("Content-Length") != gz.Header().Get("Content-Length") {
				t.Fatalf("HEAD did not match the encoded representation: %d %v", head.Code, head.Header())
			}
			reader, err := gzip.NewReader(gz.Body)
			if err != nil {
				t.Fatal(err)
			}
			decoded, err := io.ReadAll(reader)
			if err != nil || reader.Close() != nil || !bytes.Equal(decoded, raw.Body.Bytes()) {
				t.Fatalf("decoded bytes changed: %v", err)
			}
			partial := request(http.MethodGet, path, "gzip", "bytes=0-15")
			if partial.Code != 206 || partial.Header().Get("Content-Encoding") != "" || !bytes.Equal(partial.Body.Bytes(), raw.Body.Bytes()[:16]) {
				t.Fatal("byte range should refer to the uncompressed asset")
			}
			for _, offer := range []string{"", "br", "gzip;q=0, *;q=1", "gzip;q=invalid", "gzip;q=1.2"} {
				identity := request(http.MethodGet, path, offer, "")
				if identity.Header().Get("Content-Encoding") != "" || !bytes.Equal(identity.Body.Bytes(), raw.Body.Bytes()) {
					t.Errorf("expected identity for %q", offer)
				}
			}
		})
	}
	for _, path := range []string{"/static/kc/spacegrotesk-700.woff2", "/", "/preview/not-found"} {
		rec := request(http.MethodGet, path, "gzip", "")
		if rec.Header().Get("Content-Encoding") != "" {
			t.Errorf("unexpected compression of %s", path)
		}
	}
}
