package handlers

import (
	"encoding/json"
	"net/http"

	"github.com/Ulzuhan/linkup/internal/config"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/go-chi/chi/v5"
)

type APIKeyHandler struct {
	cfg           *config.Config
	apiKeyService *services.APIKeyService
	authService   *services.AuthService
}

func NewAPIKeyHandler(cfg *config.Config, apiKeyService *services.APIKeyService, authService *services.AuthService) *APIKeyHandler {
	return &APIKeyHandler{
		cfg:           cfg,
		apiKeyService: apiKeyService,
		authService:   authService,
	}
}

func (h *APIKeyHandler) List(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	keys, err := h.apiKeyService.List(session.UserID, session.IsAdmin && r.URL.Query().Get("scope") != "mine")
	if err != nil {
		sendJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	sendJSON(w, http.StatusOK, map[string]interface{}{"api_keys": keys})
}

func (h *APIKeyHandler) Create(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	var req models.CreateAPIKeyRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil || len(req.Name) > 160 {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request body"})
		return
	}

	create := h.apiKeyService.Create
	if h.cfg.IsOIDCConfigured() {
		create = h.apiKeyService.CreateOIDC
	}
	apiKey, rawSecret, err := create(req.Name, session.UserID)
	if err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	sendJSON(w, http.StatusCreated, models.APIKeyCreatedResponse{
		APIKey: *apiKey,
		Secret: rawSecret,
	})
}

func (h *APIKeyHandler) Delete(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	id := chi.URLParam(r, "id")
	if err := h.apiKeyService.Delete(id, session.UserID, session.IsAdmin && r.URL.Query().Get("scope") != "mine"); err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	sendJSON(w, http.StatusOK, map[string]bool{"success": true})
}
