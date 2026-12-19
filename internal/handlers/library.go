package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"unicode/utf8"

	"github.com/Ulzuhan/linkup/internal/services"
)

// Refuse malformed filters. Silently broadening a filtered "select all"
// would be unsafe, even if the caller supplied a valid session.
func (h *APIHandler) libraryQuery(w http.ResponseWriter, r *http.Request) (string, services.LibraryQuery, bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	var q services.LibraryQuery
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil || session.UserID == "" {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "session"})
		return "", q, false
	}
	p := r.URL.Query()
	q.DefaultDomain = h.cfg.DefaultDomain
	q.Search, q.Scope = p.Get("q"), p.Get("scope")
	q.State, q.Extra, q.Sort = p.Get("state"), p.Get("extra"), p.Get("sort")
	q.Page, _ = strconv.Atoi(p.Get("page"))
	q.Size, _ = strconv.Atoi(p.Get("size"))
	valid := utf8.ValidString(q.Search) && utf8.RuneCountInString(q.Search) <= 160 && len(q.Scope) <= 128
	switch q.State {
	case "", "active", "paused", "spent", "expired":
	default:
		valid = false
	}
	switch q.Extra {
	case "", "pin", "zero", "cap", "soon", "never":
	default:
		valid = false
	}
	switch q.Sort {
	case "", "recent", "old", "most", "least", "az", "last", "expiry":
	default:
		valid = false
	}
	if !valid {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "invalidFilter"})
		return "", q, false
	}
	return session.UserID, q, true
}

func (h *APIHandler) Library(w http.ResponseWriter, r *http.Request) {
	user, q, ok := h.libraryQuery(w, r)
	if !ok {
		return
	}
	view, err := h.linkService.Library(r.Context(), user, q)
	if err != nil {
		sendJSON(w, http.StatusInternalServerError, map[string]string{"error": "unavailable"})
		return
	}
	sendJSON(w, http.StatusOK, view)
}

func (h *APIHandler) LibraryBatch(w http.ResponseWriter, r *http.Request) {
	user, q, ok := h.libraryQuery(w, r)
	if !ok {
		return
	}
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		sendJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": "jsonRequired"})
		return
	}
	var cmd services.LibraryCommand
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&cmd) != nil || decoder.Decode(new(any)) != io.EOF {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "invalidBatch"})
		return
	}
	result, err := h.linkService.ChangeLibrary(r.Context(), user, q, cmd)
	switch {
	case errors.Is(err, services.ErrLibraryChanged):
		sendJSON(w, http.StatusConflict, map[string]string{"error": "stale"})
	case errors.Is(err, services.ErrLibraryInvalid):
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "invalidBatch"})
	case err != nil:
		sendJSON(w, http.StatusInternalServerError, map[string]string{"error": "unavailable"})
	default:
		sendJSON(w, http.StatusOK, result)
	}
}
