package handlers

import (
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
)

type DashboardHandler struct {
	cfg         *config.Config
	linkService *services.LinkService
	authService *services.AuthService
	renderer    *web.Renderer
}

func NewDashboardHandler(
	cfg *config.Config,
	linkService *services.LinkService,
	authService *services.AuthService,
	renderer *web.Renderer,
) *DashboardHandler {
	return &DashboardHandler{
		cfg:         cfg,
		linkService: linkService,
		authService: authService,
		renderer:    renderer,
	}
}

// React renders the current page from /api/library. Keep the no-script list
// accessible without transferring a second full copy of every collection.
type dashboardPage struct {
	Rows                       []models.Link
	Index, Last                int
	Previous, Next             string
	Lang, Label, Back, Forward string
}

func fallbackPage(r *http.Request, data services.DashboardPage) dashboardPage {
	q := r.URL.Query()
	index, last := data.Page, data.Last
	page := dashboardPage{Rows: data.Links, Index: index, Last: last}
	if last == 1 {
		return page
	}

	lang := q.Get("lang")
	if lang == "" {
		lang = linkLanguage(r)
	}
	switch lang {
	case "es":
		page.Label, page.Back, page.Forward = "Páginas de enlaces", "Anterior", "Siguiente"
	case "fr":
		page.Label, page.Back, page.Forward = "Pages de liens", "Précédente", "Suivante"
	case "de":
		page.Label, page.Back, page.Forward = "Linkseiten", "Zurück", "Weiter"
	default:
		lang = "en"
		page.Label, page.Back, page.Forward = "Link pages", "Previous", "Next"
	}
	page.Lang = lang
	// Preserve filters, never flash messages or unrelated query parameters.
	filters := url.Values{}
	for _, key := range []string{"folder", "tag"} {
		if v := q.Get(key); v != "" {
			filters.Set(key, v)
		}
	}
	if q.Has("lang") {
		filters.Set("lang", lang)
	}
	address := func(n int) string {
		filters.Set("page", strconv.Itoa(n))
		return "/?" + filters.Encode() + "#links"
	}
	if index > 1 {
		page.Previous = address(index - 1)
	}
	if index < last {
		page.Next = address(index + 1)
	}
	return page
}

// Dashboard renders the main UI
func (h *DashboardHandler) Dashboard(w http.ResponseWriter, r *http.Request) {
	session, _ := h.authService.GetSession(r)

	if r.URL.Query().Get("sso") == "1" {
		if session != nil {
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		if h.cfg.IsOIDCConfigured() {
			http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
			return
		}
	}

	// Without a session the front page is a front page, not an empty dashboard
	// with a sign-in button in the corner. Same shape as the other tools of the
	// house: what it is, what it does, where to sign in and where to ask.
	if session == nil {
		w.WriteHeader(http.StatusOK)
		_ = h.renderer.Render(w, "landing.html", map[string]interface{}{
			"Title":             "Short links that do not watch who clicks",
			"User":              models.UserSession{},
			"EnrollURL":         h.cfg.EnrollURL,
			"AccountSessionURL": h.cfg.ValidAccountSessionURL(),
		})
		return
	}

	if r.URL.Query().Get("analytics") == "1" {
		// No library scan or embedded owner data on the analytics shell.
		w.Header().Set("Cache-Control", "private, no-store")
		_ = h.renderer.Render(w, "analytics.html", map[string]interface{}{
			"Title": "Analytics", "User": *session, "Lang": linkLanguage(r),
		})
		return
	}

	q := r.URL.Query()
	page, parseErr := strconv.Atoi(q.Get("page"))
	if parseErr != nil {
		page = 1
	}
	data, err := h.linkService.DashboardPage(r.Context(), session.UserID, q.Get("folder"), q.Get("tag"), page)
	if err != nil {
		linkError(w, h.renderer, *session, h.cfg.QRForgeURL, nil, err)
		return
	}
	_ = h.renderer.Render(w, "dashboard.html", map[string]interface{}{
		"Title": "Dashboard", "User": *session, "Links": data.Links, "Filtered": data.Filtered,
		"Page": fallbackPage(r, data), "Folders": data.Folders, "FolderCounts": data.FolderCounts,
		"TotalLinks": data.Total, "TotalClicks": data.Clicks,
		"CurrentFolder": q.Get("folder"), "CurrentTag": q.Get("tag"),
		"Nav": "links", "Shell": "app", "PublicHost": h.cfg.PublicHost, "DefaultDomain": h.cfg.DefaultDomain,
		"QRForgeURL": h.cfg.QRForgeURL, "AccountURL": h.cfg.AccountURL, "EnrollURL": h.cfg.EnrollURL,
		"IsAdmin": session.IsAdmin, "FlashSuccess": q.Get("success"), "FlashError": q.Get("error"),
	})
}

// HandleCreateForm handles POST /links/create from standard HTML form
func (h *DashboardHandler) HandleCreateForm(w http.ResponseWriter, r *http.Request) {
	session, err := h.authService.GetSession(r)
	if err != nil || session == nil {
		http.Redirect(w, r, "/auth/login", http.StatusSeeOther)
		return
	}

	_ = r.ParseForm()

	urlInput := strings.TrimSpace(r.FormValue("url"))
	customSlug := strings.TrimSpace(r.FormValue("custom_slug"))
	domain := strings.TrimSpace(r.FormValue("domain"))
	title := strings.TrimSpace(r.FormValue("title"))
	pin := strings.TrimSpace(r.FormValue("pin"))
	iosURL := strings.TrimSpace(r.FormValue("ios_url"))
	androidURL := strings.TrimSpace(r.FormValue("android_url"))
	tagsStr := strings.TrimSpace(r.FormValue("tags"))
	folderIDStr := strings.TrimSpace(r.FormValue("folder_id"))

	var folderID *string
	if folderIDStr != "" {
		folderID = &folderIDStr
	}

	var tags []string
	if tagsStr != "" {
		for _, t := range strings.Split(tagsStr, ",") {
			cleaned := strings.TrimSpace(t)
			if cleaned != "" {
				tags = append(tags, cleaned)
			}
		}
	}

	redirectType := 302
	if r.FormValue("redirect_type") == "301" {
		redirectType = 301
	}

	var maxClicks *int
	if maxClicksStr := r.FormValue("max_clicks"); maxClicksStr != "" {
		if val, err := strconv.Atoi(maxClicksStr); err == nil && val > 0 {
			maxClicks = &val
		}
	}

	var expiresInHours *int
	if hoursStr := r.FormValue("expires_in_hours"); hoursStr != "" {
		if val, err := strconv.Atoi(hoursStr); err == nil && val > 0 {
			expiresInHours = &val
		}
	}

	// Parse A/B variants if present
	var abVariants []models.ABVariant
	abA := strings.TrimSpace(r.FormValue("ab_url_a"))
	abB := strings.TrimSpace(r.FormValue("ab_url_b"))
	if abA != "" && abB != "" {
		weightA, _ := strconv.Atoi(r.FormValue("ab_weight_a"))
		if weightA <= 0 {
			weightA = 50
		}
		weightB := 100 - weightA
		if weightB <= 0 {
			weightB = 50
		}
		abVariants = append(abVariants, models.ABVariant{Name: "Variant A", TargetURL: abA, Weight: weightA})
		abVariants = append(abVariants, models.ABVariant{Name: "Variant B", TargetURL: abB, Weight: weightB})
	}

	req := models.CreateLinkRequest{
		URL:            urlInput,
		CustomSlug:     customSlug,
		Domain:         domain,
		Title:          title,
		FolderID:       folderID,
		Tags:           tags,
		PIN:            pin,
		RedirectType:   redirectType,
		MaxClicks:      maxClicks,
		ExpiresInHours: expiresInHours,
		IOSURL:         iosURL,
		AndroidURL:     androidURL,
		ABVariants:     abVariants,
	}

	link, stripped, err := h.linkService.Create(req, session.UserID)
	if err != nil {
		http.Redirect(w, r, fmt.Sprintf("/?error=%s", err.Error()), http.StatusSeeOther)
		return
	}

	successMsg := fmt.Sprintf("Clean short link created: /%s", link.Slug)
	if len(stripped) > 0 {
		successMsg += fmt.Sprintf(" (stripped %d surveillance parameters)", len(stripped))
	}

	http.Redirect(w, r, fmt.Sprintf("/?success=%s", successMsg), http.StatusSeeOther)
}
