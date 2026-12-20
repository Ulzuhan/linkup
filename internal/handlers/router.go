package handlers

import (
	"encoding/json"
	"log"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/database"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

func NewRouter(
	cfg *config.Config,
	db *database.DB,
	linkService *services.LinkService,
	domainService *services.DomainService,
	folderService *services.FolderService,
	apiKeyService *services.APIKeyService,
	webhookService *services.WebhookService,
	csvService *services.CSVService,
	routerEngine *services.RouterEngine,
	authService *services.AuthService,
	renderer *web.Renderer,
) *chi.Mux {
	r := chi.NewRouter()

	// Base middlewares
	r.Use(Recoverer(renderer, cfg))
	r.Use(PrivacyRespectingLogger)
	r.Use(SecurityHeadersFor(cfg))

	// Static assets.
	//
	// StripPrefix is not optional: StaticFS hangs off a sub-FS already rooted at
	// "static", so without it the FileServer looks for static/css/app.css INSIDE
	// static/ and answers 404 to every stylesheet and script. The page still
	// renders — unstyled — so nothing fails loudly and no test that exercises
	// handlers notices. It shipped that way.
	r.Handle("/static/*", http.StripPrefix("/static/", web.StaticFS()))

	// Health Check
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if db.Ready(r.Context()) != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"status":"unavailable","service":"linkup"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"healthy","service":"linkup","sqlite":"ready"}`))
	})
	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"healthy","service":"linkup"}`))
	})

	// Handlers
	authHandler := NewAuthHandler(cfg, authService)
	dashboardHandler := NewDashboardHandler(cfg, linkService, authService, renderer)
	settingsHandler := NewSettingsHandler(cfg, authService, apiKeyService, domainService, webhookService, renderer)
	redirectHandler := NewRedirectHandler(cfg, linkService, routerEngine, renderer, authService, apiKeyService)
	pinHandler := NewPinHandler(cfg, linkService, renderer, authService, apiKeyService)
	apiHandler := NewAPIHandler(cfg, linkService, authService, apiKeyService)
	domainHandler := NewDomainHandler(domainService, authService, apiKeyService)
	folderHandler := NewFolderHandler(folderService, authService, apiKeyService)
	apiKeyHandler := NewAPIKeyHandler(cfg, apiKeyService, authService)
	webhookHandler := NewWebhookHandler(webhookService, authService, apiKeyService)
	bulkHandler := NewBulkHandler(csvService, authService, apiKeyService)

	// One bucket for every write path, form posts included: 60 writes a minute
	// per identity is far above any human and far below a runaway script.
	writeLimit := WriteRateLimit(services.NewTokenBucket(60, time.Minute), authService, apiKeyService)

	// Auth routes
	r.Route("/auth", func(r chi.Router) {
		r.Get("/login", authHandler.Login)
		r.Get("/callback", authHandler.Callback)
		r.Get("/logout", authHandler.Logout)
		r.Get("/me", authHandler.Me)
		r.Post("/backchannel-logout", authHandler.BackchannelLogout)
	})

	// Web Dashboard
	r.Get("/", dashboardHandler.Dashboard)
	r.Get("/settings", settingsHandler.ShowSettings)

	// The form posts share the limiter with the API: same writes, same budget.
	r.Group(func(r chi.Router) {
		r.Use(writeLimit)
		r.Post("/links/create", dashboardHandler.HandleCreateForm)
		r.Post("/settings/keys", settingsHandler.CreateAPIKeyForm)
		r.Post("/settings/domains", settingsHandler.CreateDomainForm)
		r.Post("/settings/webhooks", settingsHandler.CreateWebhookForm)
	})

	r.Post("/api/library/simulate", apiHandler.simulationHandler())

	// REST API routes
	r.Route("/api", func(r chi.Router) {
		r.Use(writeLimit)
		r.Post("/clean-preview", apiHandler.CleanPreview)

		r.Get("/library", apiHandler.Library)
		r.With(middleware.Compress(4, "application/json")).Get("/library/analytics", apiHandler.analyticsHandler())
		r.Post("/library/batch", apiHandler.LibraryBatch)

		// Links
		r.Get("/links", apiHandler.ListLinks)
		r.Post("/links", apiHandler.CreateLink)
		r.Get("/links/{id}", apiHandler.GetLink)
		r.Get("/links/{id}/qr", apiHandler.LinkQR)
		r.Get("/links/{id}/qr.svg", apiHandler.LinkQR)
		r.Get("/links/{id}/qr.png", apiHandler.LinkQR)
		r.Patch("/links/{id}", apiHandler.UpdateLink)
		r.Delete("/links/{id}", apiHandler.DeleteLink)

		// Bulk CSV
		r.Post("/links/bulk-import", bulkHandler.Import(""))
		r.With(middleware.Compress(4, "application/json")).Post("/links/bulk-import/preview", bulkHandler.Import("preview"))
		r.Post("/links/bulk-import/confirm", bulkHandler.Import("confirm"))
		r.Post("/links/bulk-import/undo", bulkHandler.Import("undo"))
		r.Get("/links/export", bulkHandler.ExportCSV)

		// Domains
		r.Get("/domains", domainHandler.List)
		r.Post("/domains", domainHandler.Create)
		r.Delete("/domains/{id}", domainHandler.Delete)

		// Folders
		r.Get("/folders", folderHandler.List)
		r.Post("/folders", folderHandler.Create)
		r.Patch("/folders/{id}", folderHandler.Update)
		r.Delete("/folders/{id}", folderHandler.Delete)

		// API Keys
		r.Get("/keys", apiKeyHandler.List)
		r.Post("/keys", apiKeyHandler.Create)
		r.Delete("/keys/{id}", apiKeyHandler.Delete)

		// Webhooks
		r.Get("/webhooks", webhookHandler.List)
		r.Post("/webhooks", webhookHandler.Create)
		r.Patch("/webhooks/{id}", webhookHandler.Update)
		r.Delete("/webhooks/{id}", webhookHandler.Delete)
	})

	r.Group(func(r chi.Router) {
		r.Use(redirectHandler.linkRequest)
		r.Get("/pin/{slug}", pinHandler.ShowForm)
		r.Head("/pin/{slug}", pinHandler.ShowForm)
		r.Post("/pin/{slug}", pinHandler.Verify)
		r.Get("/preview/{slug}", redirectHandler.Preview)
		r.Head("/preview/{slug}", redirectHandler.Preview)
		r.Get("/{slug}", redirectHandler.Redirect)
		r.Head("/{slug}", redirectHandler.Redirect)
	})

	r.NotFound(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("{\"error\":\"not_found\"}\n"))
			return
		}
		user := models.UserSession{}
		if authService != nil {
			if s, err := authService.GetSession(r); err == nil && s != nil {
				user = *s
			}
		}
		qrForgeURL := ""
		if cfg != nil {
			qrForgeURL = cfg.QRForgeURL
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNotFound)
		_ = renderer.Render(w, "error.html", map[string]interface{}{
			"User":       user,
			"Title":      "Page Not Found",
			"Heading":    "404 - Page Not Found",
			"Headline":   "This page does not exist",
			"Message":    "The page you requested does not exist.",
			"StatusCode": 404,
			"QRForgeURL": qrForgeURL,
		})
	})

	return r
}

// Recoverer catches panics cleanly with JSON for API requests and branded HTML
// for web routes instead of leaking stack traces or plain empty responses.
func Recoverer(renderer *web.Renderer, cfg *config.Config) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					if rec == http.ErrAbortHandler {
						panic(rec)
					}
					log.Printf("[PANIC] %s %s\n%s", r.Method, routePattern(r), debug.Stack())
					if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
						w.Header().Set("Content-Type", "application/json; charset=utf-8")
						w.Header().Set("Cache-Control", "no-store")
						w.WriteHeader(http.StatusInternalServerError)
						_ = json.NewEncoder(w).Encode(map[string]string{"error": "internal_server_error"})
						return
					}
					qrForgeURL := ""
					if cfg != nil {
						qrForgeURL = cfg.QRForgeURL
					}
					w.Header().Set("Content-Type", "text/html; charset=utf-8")
					w.Header().Set("Cache-Control", "no-store")
					w.WriteHeader(http.StatusInternalServerError)
					_ = renderer.Render(w, "error.html", map[string]interface{}{
						"User":       models.UserSession{},
						"Title":      "Something went wrong",
						"Heading":    "500 - Internal Server Error",
						"Headline":   "Something went wrong",
						"Message":    "We hit an unexpected problem loading this page. Try reloading in a moment.",
						"StatusCode": 500,
						"QRForgeURL": qrForgeURL,
					})
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

// Use only the route pattern. A raw alias or an unmatched path can itself
// be a private capability, even when the query string has been dropped.
func routePattern(r *http.Request) string {
	if rc := chi.RouteContext(r.Context()); rc != nil {
		if pattern := rc.RoutePattern(); pattern != "" {
			return pattern
		}
	}
	return "unmatched"
}

// PrivacyRespectingLogger excludes visitor headers and concrete paths.
func PrivacyRespectingLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)

		next.ServeHTTP(ww, r)

		if r.URL.Path == "/healthz" || r.URL.Path == "/health" {
			return
		}

		duration := time.Since(start)
		log.Printf("[HTTP] %s %s -> %d (%s)", r.Method, routePattern(r), ww.Status(), duration)
	})
}

// SecurityHeaders applies essential security headers
// The security headers travel with the application, not with whatever proxy
// happens to be in front of it.
//
// This is a self-hostable product: someone running it behind their own Caddy
// gets the same protection as the instance we run, without having to know these
// exist. Two intersecting policies from two places would also be worse than one
// from here — a header set at the edge and another set here narrow each other in
// ways nobody can read off a single file.
const contentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self'; " +
	// No 'unsafe-inline' for styles either. The templates used to carry 163
	// style= attributes and the policy had to allow them; they all moved into
	// the stylesheet, and tests/web_test.go fails the moment one comes back.
	"style-src 'self'; " +
	"img-src 'self' data:; " +
	"font-src 'self'; " +
	"connect-src 'self'; " +
	"form-action 'self'; " +
	"base-uri 'none'; " +
	"frame-ancestors 'none'"

func SecurityHeaders(next http.Handler) http.Handler {
	return SecurityHeadersFor(nil)(next)
}

func SecurityHeadersFor(cfg *config.Config) func(http.Handler) http.Handler {
	csp := contentSecurityPolicy
	if origin := cfg.AccountSessionOrigin(); origin != "" {
		csp = strings.Replace(csp, "connect-src 'self'", "connect-src 'self' "+origin, 1)
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Security-Policy", csp)
			w.Header().Set("Cache-Control", "private, no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			// DENY rather than SAMEORIGIN: nothing here is meant to be framed, and
			// frame-ancestors 'none' above says the same to browsers that read CSP.
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
			w.Header().Set("Permissions-Policy",
				"camera=(), microphone=(), geolocation=(), payment=(), usb=()")
			// X-XSS-Protection is deliberately absent. It is obsolete, browsers
			// ignore it, and in the versions that did not it introduced its own
			// vulnerabilities. CSP is what does this job now.
			next.ServeHTTP(w, r)
		})
	}
}
