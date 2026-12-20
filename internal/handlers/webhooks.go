package handlers

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/go-chi/chi/v5"
)

type WebhookHandler struct {
	webhookService *services.WebhookService
	authService    *services.AuthService
	apiKeyService  *services.APIKeyService
}

func NewWebhookHandler(webhookService *services.WebhookService, authService *services.AuthService, apiKeyService *services.APIKeyService) *WebhookHandler {
	return &WebhookHandler{
		webhookService: webhookService,
		authService:    authService,
		apiKeyService:  apiKeyService,
	}
}

func (h *WebhookHandler) List(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	webhooks, err := h.webhookService.List(session.UserID, session.IsAdmin && r.URL.Query().Get("scope") != "mine")
	if err != nil {
		sendJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	sendJSON(w, http.StatusOK, map[string]interface{}{"webhooks": webhooks})
}

func (h *WebhookHandler) Create(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	var req models.CreateWebhookRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request body"})
		return
	}

	wh, err := h.webhookService.Create(req, session.UserID)
	if err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid webhook URL or events"})
		return
	}
	if strings.TrimSpace(req.Secret) != "" {
		wh.Secret = ""
	}
	webhookResponse(w, http.StatusCreated, wh)
}

func webhookResponse(w http.ResponseWriter, status int, wh *models.Webhook) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	sendJSON(w, status, struct {
		*models.Webhook
		SigningSecret string `json:"signing_secret,omitempty"`
	}{wh, wh.Secret})
}

func (h *WebhookHandler) Update(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}
	var req models.UpdateWebhookRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request"})
		return
	}
	wh, err := h.webhookService.Update(r.Context(), chi.URLParam(r, "id"), session.UserID, req)
	if err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid webhook or events"})
		return
	}
	webhookResponse(w, http.StatusOK, wh)
}

func (h *WebhookHandler) Delete(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}

	id := chi.URLParam(r, "id")
	if err := h.webhookService.Delete(id, session.UserID, session.IsAdmin && r.URL.Query().Get("scope") != "mine"); err != nil {
		sendJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	sendJSON(w, http.StatusOK, map[string]bool{"success": true})
}
