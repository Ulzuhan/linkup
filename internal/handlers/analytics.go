package handlers

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/Ulzuhan/linkup/internal/services"
)

// The library is personal even for operators. Do not broaden invalid scopes,
// and do not accept an owner or a search string from the browser.
func (h *APIHandler) analyticsHandler() http.HandlerFunc {
	bucket := services.NewTokenBucket(120, time.Minute)
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		session := getAuthSession(r, h.authService, h.apiKeyService)
		if session == nil || session.UserID == "" {
			sendJSON(w, 401, map[string]string{"error": "session"})
			return
		}
		if !bucket.Allow(session.UserID) {
			w.Header().Set("Retry-After", "1")
			sendJSON(w, 429, map[string]string{"error": "busy"})
			return
		}
		p, err := url.ParseQuery(r.URL.RawQuery)
		valid := err == nil
		for key, vals := range p {
			if (key != "link" && key != "scope" && key != "days") || len(vals) != 1 || len(vals[0]) > 128 || !utf8.ValidString(vals[0]) || vals[0] == "" {
				valid = false
			}
		}
		q := services.AnalyticsQuery{Scope: p.Get("scope"), LinkID: p.Get("link"), Days: 30, DefaultDomain: h.cfg.DefaultDomain}
		if p.Has("days") {
			q.Days, _ = strconv.Atoi(p.Get("days"))
		}
		if !valid {
			sendJSON(w, 400, map[string]string{"error": "invalidFilter"})
			return
		}
		out, err := h.linkService.Analytics(r.Context(), session.UserID, q)
		switch {
		case errors.Is(err, services.ErrAnalyticsFilter):
			sendJSON(w, 400, map[string]string{"error": "invalidFilter"})
		case errors.Is(err, services.ErrLinkNotFound):
			sendJSON(w, 404, map[string]string{"error": "link"})
		case err != nil:
			sendJSON(w, 500, map[string]string{"error": "unavailable"})
		default:
			sendJSON(w, 200, out)
		}
	}
}
