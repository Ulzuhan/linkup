package services

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Ulzuhan/linkup/internal/database"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/google/uuid"
)

type WebhookService struct {
	db               *database.DB
	mu               sync.Mutex
	last             map[string]models.WebhookDelivery
	pending          []hookBatch
	waiting, workers int
	closing          bool
	jobs             sync.WaitGroup
	lifetime         context.Context
	stop             context.CancelFunc
	httpClient       *http.Client
	// validateTarget gates every user-supplied URL. It is a field and not a
	// direct call so tests can reach an httptest server, which always binds
	// loopback and is therefore refused by the real validator. Production code
	// never replaces it; the only setter is named for what it is.
	validateTarget func(string) (*url.URL, error)
}

func NewWebhookService(db *database.DB) *WebhookService {
	lifetime, stop := context.WithCancel(context.Background())
	return &WebhookService{
		lifetime: lifetime, stop: stop,
		db: db, last: make(map[string]models.WebhookDelivery),
		// The hardened client: bounded and, above all, it does not follow
		// redirects. See egress.go for why that matters.
		httpClient:     NewOutboundClient(5 * time.Second),
		validateTarget: ValidateOutboundURL,
	}
}

// AllowReservedTargetsForTesting relaxes destination checks to scheme only.
//
// It exists so the delivery and signature tests can talk to an httptest server
// on loopback. Calling it from anything that is not a test re-opens the SSRF
// this validation closes, and the name is deliberately impossible to mistake
// for something reasonable in a code review.
func (s *WebhookService) AllowReservedTargetsForTesting() {
	s.validateTarget = func(raw string) (*url.URL, error) {
		parsed, err := url.Parse(strings.TrimSpace(raw))
		if err != nil {
			return nil, fmt.Errorf("%w: %s", ErrInvalidOutboundURL, err)
		}
		if parsed.Scheme != "http" && parsed.Scheme != "https" {
			return nil, fmt.Errorf("%w: scheme %q is not allowed", ErrInvalidOutboundURL, parsed.Scheme)
		}
		return parsed, nil
	}
}

// Create registers a new webhook endpoint
func (s *WebhookService) Create(req models.CreateWebhookRequest, username string) (*models.Webhook, error) {
	// Refuse anything we are not willing to call before it ever reaches the
	// database. A stored bad URL is a stored SSRF.
	parsed, err := s.validateTarget(req.URL)
	if err != nil {
		return nil, err
	}
	if parsed.User != nil || parsed.Fragment != "" || len(req.URL) > 2048 || len(req.Secret) > 512 {
		return nil, ErrInvalidOutboundURL
	}
	url := parsed.String()

	secret := strings.TrimSpace(req.Secret)
	if secret == "" {
		b := make([]byte, 24)
		_, _ = rand.Read(b)
		secret = hex.EncodeToString(b)
	}

	if len(req.Events) == 0 {
		req.Events = []string{"link.created", "link.expired", "link.self_destructed"}
	}
	events, err := validatedEvents(req.Events)
	if err != nil {
		return nil, err
	}

	wh := &models.Webhook{
		ID:     uuid.New().String(),
		UserID: username,
		URL:    url,
		Secret: secret,
		Events: events, Compact: req.Compact,
		IsActive:  true,
		CreatedAt: time.Now().Unix(),
	}

	query := `INSERT INTO webhooks (id, user_id, url, secret, events, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
	if _, err := s.db.Exec(query, wh.ID, wh.UserID, wh.URL, wh.Secret, storedEvents(wh.Events, wh.Compact), 1, wh.CreatedAt); err != nil {
		return nil, fmt.Errorf("failed to save webhook: %w", err)
	}

	return wh, nil
}

// List returns webhooks for a user
func (s *WebhookService) List(username string, isAdmin bool) ([]models.Webhook, error) {
	var query string
	var args []interface{}

	if isAdmin {
		query = `SELECT id, user_id, url, events, is_active, created_at FROM webhooks ORDER BY created_at DESC`
	} else {
		query = `SELECT id, user_id, url, events, is_active, created_at FROM webhooks WHERE user_id = ? ORDER BY created_at DESC`
		args = append(args, username)
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var webhooks []models.Webhook
	for rows.Next() {
		var w models.Webhook
		var isActive int
		if err := rows.Scan(&w.ID, &w.UserID, &w.URL, &w.Events, &isActive, &w.CreatedAt); err != nil {
			return nil, err
		}
		w.IsActive = isActive == 1
		w.Events, w.Compact = readEvents(w.Events)
		s.mu.Lock()
		if delivery, ok := s.last[w.ID]; ok {
			w.Delivery = &delivery
		}
		s.mu.Unlock()
		webhooks = append(webhooks, w)
	}
	return webhooks, rows.Err()
}

// Delete removes a webhook
func (s *WebhookService) Delete(id, username string, isAdmin bool) error {
	var query string
	var args []interface{}

	if isAdmin {
		query = `DELETE FROM webhooks WHERE id = ?`
		args = append(args, id)
	} else {
		query = `DELETE FROM webhooks WHERE id = ? AND user_id = ?`
		args = append(args, id, username)
	}

	res, err := s.db.Exec(query, args...)
	if err != nil {
		return err
	}
	rowsAffected, _ := res.RowsAffected()
	if rowsAffected == 0 {
		return fmt.Errorf("webhook not found or unauthorized")
	}
	s.mu.Lock()
	delete(s.last, id)
	s.mu.Unlock()
	return nil
}

func isSubscribedToEvent(subscribedEvents, event string) bool {
	if subscribedEvents == "" || subscribedEvents == "*" {
		return true
	}
	for _, e := range strings.Split(subscribedEvents, ",") {
		if strings.TrimSpace(e) == event || strings.TrimSpace(e) == "*" {
			return true
		}
	}
	return false
}

func computeHMACSHA256(message []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(message)
	return hex.EncodeToString(mac.Sum(nil))
}
