package handlers

import (
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"strings"
	"time"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
	"github.com/go-chi/chi/v5"
)

type PinHandler struct {
	cfg         *config.Config
	linkService *services.LinkService
	renderer    *web.Renderer
	// guard budgets attempts PER LINK, not per visitor. Per visitor would need
	// an address, and this product does not look at addresses. The link is the
	// thing being attacked anyway, so it is the right thing to protect.
	guard *services.PINGuard
	// Igual que en la vista previa: sólo para la cabecera. La página del PIN es
	// pública por definición —quien la ve es justo quien no tiene por qué tener
	// cuenta— pero el dueño del enlace que llega desde su panel no debería ver
	// un botón de «entrar» estando dentro.
	authService   *services.AuthService
	apiKeyService *services.APIKeyService
}

func NewPinHandler(
	cfg *config.Config,
	linkService *services.LinkService,
	renderer *web.Renderer,
	authService *services.AuthService,
	apiKeyService *services.APIKeyService,
) *PinHandler {
	return &PinHandler{
		cfg:           cfg,
		linkService:   linkService,
		renderer:      renderer,
		guard:         services.NewPINGuard(5, 15*time.Minute),
		authService:   authService,
		apiKeyService: apiKeyService,
	}
}

// cabecera: la sesión si la hay, vacía si no. Vacía es un estado válido.
func (h *PinHandler) cabecera(r *http.Request) models.UserSession {
	if s := getAuthSession(r, h.authService, h.apiKeyService); s != nil {
		return *s
	}
	return models.UserSession{}
}

// ShowForm handles GET /pin/:slug
func (h *PinHandler) ShowForm(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	if slug == "" {
		http.NotFound(w, r)
		return
	}

	domain := extractDomain(r.Host, h.cfg.PublicHost, h.cfg.DefaultDomain)
	link, err := h.linkService.Resolve(domain, slug)
	if err != nil {
		linkError(w, h.renderer, h.cabecera(r), h.cfg.QRForgeURL, link, err)
		return
	}

	if !link.HasPIN {
		http.Redirect(w, r, "/preview/"+slug, http.StatusSeeOther)
		return
	}

	if locked, remaining := h.guard.Locked(link.ID); locked {
		h.renderRejection(w, r, slug, remaining)
		return
	}

	_ = h.renderer.Render(w, "pin.html", map[string]interface{}{
		"User":       h.cabecera(r),
		"Title":      "Enter PIN - " + slug,
		"Slug":       slug,
		"QRForgeURL": h.cfg.QRForgeURL,
	})
}

// Verify handles POST /pin/:slug
func (h *PinHandler) Verify(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	if slug == "" {
		http.NotFound(w, r)
		return
	}

	domain := extractDomain(r.Host, h.cfg.PublicHost, h.cfg.DefaultDomain)
	link, err := h.linkService.Resolve(domain, slug)
	if err != nil {
		linkError(w, h.renderer, h.cabecera(r), h.cfg.QRForgeURL, link, err)
		return
	}

	if !link.HasPIN {
		http.Redirect(w, r, "/preview/"+slug, http.StatusSeeOther)
		return
	}

	// Read only the request body, never a PIN in the URL. Slow uploads
	// must not hold the per-link verification slot.
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	inline := r.PostFormValue("continue") == "inline" && r.Header.Get("Accept") == "application/json"
	pinInput := strings.TrimSpace(r.PostFormValue("pin"))
	current, target, wait, err := h.tryPIN(r, domain, link, pinInput)
	switch {
	case errors.Is(err, services.ErrPINRequired):
		if inline {
			sendJSON(w, http.StatusConflict, map[string]string{"error": "link_changed"})
			return
		}
		// The link or its PIN changed while the form was being checked.
		http.Redirect(w, r, "/pin/"+slug, http.StatusSeeOther)
		return
	case errors.Is(err, errPINRejected):
		if inline {
			status := http.StatusUnauthorized
			if wait > 0 {
				status = http.StatusTooManyRequests
				w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())+1))
			}
			sendJSON(w, status, map[string]string{"error": "pin_rejected"})
			return
		}
		h.renderRejection(w, r, slug, wait)
		return
	case err != nil:
		linkError(w, h.renderer, h.cabecera(r), h.cfg.QRForgeURL, current, err)
		return
	}
	// A fetch followed by a standalone navigation keeps the POST out of
	// history. Back cannot resubmit a PIN or debit another click.
	if inline {
		sendJSON(w, http.StatusOK, map[string]string{"target": target})
		return
	}
	if r.PostFormValue("continue") == "browser" {
		continueInBrowser(w, r, target)
		return
	}
	redirectTarget(w, r, target, current.RedirectType)
}

func (h *PinHandler) renderRejection(w http.ResponseWriter, r *http.Request, slug string, wait time.Duration) {
	code, message := http.StatusUnauthorized, "Incorrect PIN code. Please try again."
	if wait > 0 {
		code = http.StatusTooManyRequests
		message = "Too many attempts on this link. Try again in " + humanWait(wait) + "."
		w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())+1))
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(code)
	_ = h.renderer.Render(w, "pin.html", map[string]interface{}{
		"User": h.cabecera(r), "Title": "Enter PIN - " + slug, "Slug": slug,
		"Error": message, "Retry": w.Header().Get("Retry-After"), "QRForgeURL": h.cfg.QRForgeURL,
	})
}

var errPINRejected = errors.New("PIN rejected")

// Release the slot before rendering a page or looking up a dashboard session.
// An unrelated identity-provider delay must not block the next PIN attempt.
func (h *PinHandler) tryPIN(r *http.Request, domain string, link *models.Link, pin string) (*models.Link, string, time.Duration, error) {
	release, err := h.guard.Begin(r.Context(), link.ID)
	if err != nil {
		return nil, "", 0, err
	}
	defer release()
	// An earlier submission may have just consumed the final click.
	latest, err := h.linkService.Resolve(domain, link.Slug)
	if err != nil {
		return latest, "", 0, err
	}
	if latest.ID != link.ID || latest.PinHash != link.PinHash {
		return nil, "", 0, services.ErrPINRequired
	}
	if locked, remaining := h.guard.Locked(link.ID); locked {
		return nil, "", remaining, errPINRejected
	}
	if !services.VerifyPIN(pin, link.PinHash) {
		h.guard.Failed(link.ID)
		return nil, "", 0, errPINRejected
	}
	current, target, err := h.linkService.Open(r.Context(), domain, link.Slug, link, nil)
	if err == nil {
		h.guard.Succeeded(link.ID)
	}
	return current, target, 0, err
}

// With form-action 'self', browsers can block even a 302 issued after a
// same-origin POST. Complete the POST here. The destination is a separate
// GET, never a form submission. Non-form clients retain their 301/302.
var pinContinuation = template.Must(template.New("continue").Parse(`<!doctype html>
<html lang="{{.Lang}}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url={{.Target}}">
<title>LinkUp</title>
</head><body><main><a rel="noreferrer" href="{{.Target}}">{{.Label}}</a></main></body></html>`))

func continueInBrowser(w http.ResponseWriter, r *http.Request, target string) {
	lang := r.PostFormValue("lang")
	if lang == "" {
		lang = linkLanguage(r)
	}
	label := "Continue to destination"
	switch lang {
	case "es":
		label = "Ir al destino"
	case "fr":
		label = "Accéder à la destination"
	case "de":
		label = "Weiter zum Ziel"
	default:
		lang = "en"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Language", lang)
	_ = pinContinuation.Execute(w, struct{ Lang, Label, Target string }{lang, label, target})
}

func extractDomain(hostHeader, publicHost, defaultDomain string) string {
	host := strings.ToLower(hostHeader)
	host = strings.Split(host, ":")[0]
	if host != "localhost" && host != "127.0.0.1" && host != publicHost && host != defaultDomain {
		return host
	}
	return ""
}

// humanWait renders a lockout in the coarsest unit that is still honest.
func humanWait(d time.Duration) string {
	if d < time.Minute {
		return fmt.Sprintf("%d seconds", int(d.Seconds())+1)
	}
	return fmt.Sprintf("%d minutes", int(d.Minutes())+1)
}
