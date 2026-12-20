package handlers

import (
	"net/http"
	"strings"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
)

type SettingsHandler struct {
	cfg            *config.Config
	authService    *services.AuthService
	apiKeyService  *services.APIKeyService
	domainService  *services.DomainService
	webhookService *services.WebhookService
	renderer       *web.Renderer
}

func NewSettingsHandler(
	cfg *config.Config,
	authService *services.AuthService,
	apiKeyService *services.APIKeyService,
	domainService *services.DomainService,
	webhookService *services.WebhookService,
	renderer *web.Renderer,
) *SettingsHandler {
	return &SettingsHandler{
		cfg:            cfg,
		authService:    authService,
		apiKeyService:  apiKeyService,
		domainService:  domainService,
		webhookService: webhookService,
		renderer:       renderer,
	}
}

// ShowSettings renders GET /settings
func (h *SettingsHandler) ShowSettings(w http.ResponseWriter, r *http.Request) {
	session, err := h.authService.GetSession(r)
	if err != nil || session == nil {
		http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
		return
	}

	// Avoid placing credentials or webhook addresses in hidden markup.
	// Each panel fetches its own account-scoped list only when opened.
	if r.URL.Query().Has("new_key") {
		w.Header().Set("Referrer-Policy", "no-referrer")
		http.Redirect(w, r, "/settings?tab=api", http.StatusSeeOther)
		return
	}
	h.renderSettings(w, *session, "", "")
}

func (h *SettingsHandler) renderSettings(w http.ResponseWriter, user models.UserSession, secret, kind string) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Robots-Tag", "noindex, noarchive")
	_ = h.renderer.Render(w, "settings.html", map[string]interface{}{
		"Title": "Settings", "Nav": "settings", "Shell": "app", "User": user,
		"DefaultDomain": h.cfg.DefaultDomain, "QRForgeURL": h.cfg.QRForgeURL,
		"AccountURL": h.cfg.AccountURL, "EnrollURL": h.cfg.EnrollURL,
		"OneTimeSecret": secret, "SecretKind": kind,
	})
}

// CreateAPIKeyForm handles POST /settings/keys
func (h *SettingsHandler) CreateAPIKeyForm(w http.ResponseWriter, r *http.Request) {
	session, err := h.authService.GetSession(r)
	if err != nil || session == nil {
		http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	if r.ParseForm() != nil {
		http.Error(w, "Invalid form", http.StatusBadRequest)
		return
	}
	name := strings.TrimSpace(r.PostFormValue("name"))

	create := h.apiKeyService.Create
	if h.cfg.IsOIDCConfigured() {
		create = h.apiKeyService.CreateOIDC
	}
	_, secret, err := create(name, session.UserID)
	if err != nil {
		http.Redirect(w, r, "/settings?error=1", http.StatusSeeOther)
		return
	}

	h.renderSettings(w, *session, secret, "API key")
}

// CreateDomainForm handles POST /settings/domains
func (h *SettingsHandler) CreateDomainForm(w http.ResponseWriter, r *http.Request) {
	session, err := h.authService.GetSession(r)
	if err != nil || session == nil {
		http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	if r.ParseForm() != nil {
		http.Error(w, "Invalid form", http.StatusBadRequest)
		return
	}
	domain := strings.TrimSpace(r.PostFormValue("domain"))

	_, err = h.domainService.Create(domain, session.UserID)
	if err != nil {
		http.Redirect(w, r, "/settings?error=1", http.StatusSeeOther)
		return
	}

	http.Redirect(w, r, "/settings?success=Custom+domain+added+successfully", http.StatusSeeOther)
}

// CreateWebhookForm handles POST /settings/webhooks
func (h *SettingsHandler) CreateWebhookForm(w http.ResponseWriter, r *http.Request) {
	session, err := h.authService.GetSession(r)
	if err != nil || session == nil {
		http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	if r.ParseForm() != nil {
		http.Error(w, "Invalid form", http.StatusBadRequest)
		return
	}
	url := strings.TrimSpace(r.PostFormValue("url"))
	secret := strings.TrimSpace(r.PostFormValue("secret"))
	events := r.PostForm["events"]

	req := models.CreateWebhookRequest{
		URL:    url,
		Secret: secret,
		Events: events, Compact: true,
	}

	wh, err := h.webhookService.Create(req, session.UserID)
	if err != nil {
		http.Redirect(w, r, "/settings?error=1", http.StatusSeeOther)
		return
	}

	if secret == "" {
		h.renderSettings(w, *session, wh.Secret, "Webhook signing key")
		return
	}
	http.Redirect(w, r, "/settings?tab=webhooks&success=1", http.StatusSeeOther)
}
