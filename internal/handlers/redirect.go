package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
	"github.com/go-chi/chi/v5"
)

// Local development serves plain HTTP. The QR and the clipboard must agree.
func shortAddress(cfg *config.Config, domain, slug string) string {
	if cfg.DevMode && domain == cfg.DefaultDomain {
		switch (&url.URL{Host: domain}).Hostname() {
		case "localhost", "127.0.0.1", "::1":
			return "http://" + domain + "/" + slug
		}
	}
	return "https://" + domain + "/" + slug
}

type RedirectHandler struct {
	cfg          *config.Config
	linkService  *services.LinkService
	routerEngine *services.RouterEngine
	renderer     *web.Renderer
	// Sólo para la vista previa, y sólo para pintar la cabecera.
	//
	// La página es PÚBLICA y lo seguirá siendo: cualquiera con el enlace puede
	// ver a dónde lleva antes de ir, que es su razón de existir. Pero quien
	// llega desde su propio panel estando dentro veía una cabecera de
	// desconocido —con el botón de entrar— y parecía que la sesión se había
	// caído. Leer la sesión aquí no decide NADA sobre el acceso; decide qué
	// nombre aparece arriba a la derecha.
	authService   *services.AuthService
	apiKeyService *services.APIKeyService
}

func NewRedirectHandler(
	cfg *config.Config,
	linkService *services.LinkService,
	routerEngine *services.RouterEngine,
	renderer *web.Renderer,
	authService *services.AuthService,
	apiKeyService *services.APIKeyService,
) *RedirectHandler {
	return &RedirectHandler{
		cfg:           cfg,
		linkService:   linkService,
		routerEngine:  routerEngine,
		renderer:      renderer,
		authService:   authService,
		apiKeyService: apiKeyService,
	}
}

// cabecera devuelve la sesión para pintar la cabecera, o una vacía si no hay.
// Una vacía es un estado válido aquí, no un error: la vista previa es pública.
func (h *RedirectHandler) cabecera(r *http.Request) models.UserSession {
	if s := getAuthSession(r, h.authService, h.apiKeyService); s != nil {
		return *s
	}
	return models.UserSession{}
}

// Redirect handles GET /:slug
func (h *RedirectHandler) Redirect(w http.ResponseWriter, r *http.Request) {
	slug := chi.URLParam(r, "slug")
	if slug == "" {
		http.NotFound(w, r)
		return
	}

	domain := extractDomain(r.Host, h.cfg.PublicHost, h.cfg.DefaultDomain)
	link, target, err := h.linkService.Open(r.Context(), domain, slug, nil, func(link *models.Link) (string, string) {
		return h.routerEngine.ResolveDestination(r, link)
	})
	if errors.Is(err, services.ErrPINRequired) {
		http.Redirect(w, r, "/pin/"+slug, http.StatusSeeOther)
		return
	}
	if err != nil {
		linkError(w, h.renderer, h.cabecera(r), h.cfg.QRForgeURL, link, err)
		return
	}
	redirectTarget(w, r, target, link.RedirectType)
}

// Preview handles GET /preview/:slug
func (h *RedirectHandler) Preview(w http.ResponseWriter, r *http.Request) {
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

	// The destination is the protected capability. Showing it in a public
	// preview would bypass the PIN just as surely as redirecting to it.
	if link.HasPIN {
		http.Redirect(w, r, "/pin/"+slug, http.StatusSeeOther)
		return
	}

	var stripped []string
	cleanURL := link.TargetURL
	limited := link.MaxClicks != nil && *link.MaxClicks > 0
	parsed, parseErr := url.Parse(link.TargetURL)
	hostOnly := limited || parseErr != nil || parsed.User != nil
	if hostOnly {
		// Never put user info from an old URL or a click-limited target
		// in markup, clipboard data or a prefetchable link.
		cleanURL = ""
		if parseErr == nil {
			cleanURL = parsed.Host
		}
	} else if original, removed, _ := services.CleanURL(link.OriginalURL, h.cfg.PublicHost); original == link.TargetURL {
		// Edits change TargetURL while OriginalURL retains the first submission.
		stripped = removed
	}
	// La intención, no un parámetro suelto: QR-Forge abre el formulario con la
	// URL corta en modo estático. El título de la biblioteca es privado.
	//
	// Y se manda la URL CORTA, no el destino, que es lo que llevaba antes. Un
	// QR del destino se salta a LinkUp: no cuenta el clic y deja de poder
	// cambiarse. Además la nota que enseña QR-Forge —«este enlace ya es dinámico
	// en LinkUp»— solo es cierta si lo que codifica es el enlace corto.
	dominioQR := link.Domain
	if dominioQR == "" {
		dominioQR = h.cfg.DefaultDomain
	}
	urlCorta := shortAddress(h.cfg, dominioQR, link.Slug)

	qrForgeLink := ""
	if h.cfg.QRForgeURL != "" {
		qrForgeLink = fmt.Sprintf("%s/new?url=%s&from=linkup", strings.TrimSuffix(h.cfg.QRForgeURL, "/"), url.QueryEscape(urlCorta))
	}

	data := models.PublicPreviewData{
		Slug:           link.Slug,
		CleanURL:       cleanURL,
		StrippedParams: stripped,
		HasPIN:         link.HasPIN,
		IsExpired:      link.IsExpired(),
		ExpiryReason:   link.ExpiryReason(),
		QRForgeLink:    qrForgeLink,
		BaseDomain:     dominioQR,
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_ = h.renderer.Render(w, "preview.html", map[string]interface{}{
		"Title":          "Safe Preview - " + link.Slug,
		"Slug":           data.Slug,
		"CleanURL":       data.CleanURL,
		"Limited":        limited,
		"HostOnly":       hostOnly,
		"Routed":         link.IOSURL != "" || link.AndroidURL != "" || len(link.LocaleRouting) > 0 || len(link.ABVariants) > 0,
		"StrippedParams": data.StrippedParams,
		"HasPIN":         data.HasPIN,
		"IsExpired":      data.IsExpired,
		"ExpiryReason":   data.ExpiryReason,
		"QRForgeLink":    data.QRForgeLink,
		"BaseDomain":     data.BaseDomain,
		"QRForgeURL":     h.cfg.QRForgeURL,
		"AccountURL":     h.cfg.AccountURL,
		"EnrollURL":      h.cfg.EnrollURL,
		"User":           h.cabecera(r),
	})
}
