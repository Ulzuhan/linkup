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
	cfg           *config.Config
	linkService   *services.LinkService
	domainService *services.DomainService
	folderService *services.FolderService
	authService   *services.AuthService
	renderer      *web.Renderer
}

func NewDashboardHandler(
	cfg *config.Config,
	linkService *services.LinkService,
	domainService *services.DomainService,
	folderService *services.FolderService,
	authService *services.AuthService,
	renderer *web.Renderer,
) *DashboardHandler {
	return &DashboardHandler{
		cfg:           cfg,
		linkService:   linkService,
		domainService: domainService,
		folderService: folderService,
		authService:   authService,
		renderer:      renderer,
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

func fallbackPage(r *http.Request, links []models.Link) dashboardPage {
	const size = 25
	q := r.URL.Query()
	index, err := strconv.Atoi(q.Get("page"))
	if err != nil {
		index = 1
	}
	last := max(1, (len(links)+size-1)/size)
	index = min(max(index, 1), last)
	start := (index - 1) * size
	page := dashboardPage{Rows: links[start:min(start+size, len(links))], Index: index, Last: last}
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

	var links []models.Link
	var folders []models.Folder
	var domains []models.CustomDomain
	var totalClicks int
	var totalLinks int
	var activeLinks, protectedLinks, totalStripped int
	var lastClickAt int64
	folderCounts := map[string]int{}

	flashSuccess := r.URL.Query().Get("success")
	flashError := r.URL.Query().Get("error")
	folderFilter := r.URL.Query().Get("folder")
	tagFilter := r.URL.Query().Get("tag")

	currentUser := models.UserSession{}
	if session != nil {
		currentUser = *session
		userLinks, err := h.linkService.ListByUser(session.UserID, session.IsAdmin)
		if err == nil {
			folders, _ = h.folderService.List(session.UserID, session.IsAdmin)
			domains, _ = h.domainService.List(session.UserID, session.IsAdmin)

			// Filter in place. This slice is private to the request.
			links = userLinks[:0]
			for _, l := range userLinks {
				totalClicks += l.ClickCount

				// The tiles at the top read the whole collection, not the
				// filtered view: a folder with three links still sits under
				// the same totals.
				if !l.IsExpired() {
					activeLinks++
				}
				if l.HasPIN || (l.ExpiresAt != nil && *l.ExpiresAt > 0) || (l.MaxClicks != nil && *l.MaxClicks > 0) {
					protectedLinks++
				}
				if l.LastClickedAt != nil && *l.LastClickedAt > lastClickAt {
					lastClickAt = *l.LastClickedAt
				}
				if l.FolderID != nil {
					folderCounts[*l.FolderID]++
				}
				// What was stripped is not stored — only the result is — so
				// it is recomputed from the original. Cheap: a parse per link.
				if _, stripped, err := services.CleanURL(l.OriginalURL, h.cfg.PublicHost); err == nil {
					totalStripped += len(stripped)
				}

				// Apply folder filter
				if folderFilter != "" && (l.FolderID == nil || *l.FolderID != folderFilter) {
					continue
				}

				// Apply tag filter
				if tagFilter != "" {
					hasTag := false
					for _, t := range l.Tags {
						if strings.EqualFold(t, tagFilter) {
							hasTag = true
							break
						}
					}
					if !hasTag {
						continue
					}
				}

				links = append(links, l)
			}
			totalLinks = len(userLinks)
		}
	}

	data := models.DashboardData{
		User:           currentUser,
		Links:          links,
		Folders:        folders,
		CustomDomains:  domains,
		CurrentFolder:  folderFilter,
		CurrentTag:     tagFilter,
		TotalLinks:     totalLinks,
		TotalClicks:    totalClicks,
		ActiveLinks:    activeLinks,
		ProtectedLinks: protectedLinks,
		TotalStripped:  totalStripped,
		LastClickAt:    lastClickAt,
		FolderCounts:   folderCounts,
		PublicHost:     h.cfg.PublicHost,
		DefaultDomain:  h.cfg.DefaultDomain,
		QRForgeURL:     h.cfg.QRForgeURL,
		AccountURL:     h.cfg.AccountURL,
		EnrollURL:      h.cfg.EnrollURL,
		IsAdmin:        currentUser.IsAdmin,
		FlashSuccess:   flashSuccess,
		FlashError:     flashError,
	}

	w.WriteHeader(http.StatusOK)
	_ = h.renderer.Render(w, "dashboard.html", map[string]interface{}{
		"Title":          "Dashboard",
		"User":           data.User,
		"Links":          data.Links,
		"Page":           fallbackPage(r, data.Links),
		"Folders":        data.Folders,
		"CustomDomains":  data.CustomDomains,
		"CurrentFolder":  data.CurrentFolder,
		"CurrentTag":     data.CurrentTag,
		"Nav":            "links",
		"Shell":          "app",
		"TotalLinks":     data.TotalLinks,
		"TotalClicks":    data.TotalClicks,
		"ActiveLinks":    data.ActiveLinks,
		"ProtectedLinks": data.ProtectedLinks,
		"TotalStripped":  data.TotalStripped,
		"LastClickAt":    data.LastClickAt,
		"FolderCounts":   data.FolderCounts,
		"PublicHost":     data.PublicHost,
		"DefaultDomain":  data.DefaultDomain,
		"QRForgeURL":     data.QRForgeURL,
		"AccountURL":     data.AccountURL,
		"EnrollURL":      data.EnrollURL,
		"IsAdmin":        data.IsAdmin,
		"FlashSuccess":   data.FlashSuccess,
		"FlashError":     data.FlashError,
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
