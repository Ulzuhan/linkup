package handlers

import (
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"time"

	"github.com/Ulzuhan/linkup/internal/services"
)

// Use a body to keep draft destinations out of URLs and access logs. A
// read-only preview must not exhaust the owner's separate write allowance.
func (h *APIHandler) simulationHandler() http.HandlerFunc {
	bucket := services.NewTokenBucket(240, time.Minute)
	return func(w http.ResponseWriter, r *http.Request) {
		session := getAuthSession(r, h.authService, h.apiKeyService)
		if session == nil {
			sendJSON(w, 401, map[string]string{"error": "Unauthorized"})
			return
		}
		if !bucket.Allow(session.UserID) {
			w.Header().Set("Retry-After", "1")
			sendJSON(w, 429, map[string]string{"error": "Too many previews"})
			return
		}
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if media != "application/json" {
			sendJSON(w, 415, map[string]string{"error": "Expected JSON"})
			return
		}
		var draft services.SimulationDraft
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&draft) != nil || dec.Decode(new(any)) != io.EOF {
			sendJSON(w, 400, map[string]string{"error": "Invalid preview"})
			return
		}
		sendJSON(w, 200, h.linkService.Simulate(draft))
	}
}
