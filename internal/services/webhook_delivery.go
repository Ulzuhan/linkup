package services

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/google/uuid"
)

var ErrWebhookEvents = errors.New("select valid link events")

func validatedEvents(events []string) (string, error) {
	seen := map[string]bool{}
	if len(events) == 0 {
		return "", ErrWebhookEvents
	}
	for _, event := range events {
		switch event {
		case "link.created", "link.expired", "link.self_destructed", "link.deleted":
		case "*":
			if len(events) != 1 {
				return "", ErrWebhookEvents
			}
		default:
			return "", ErrWebhookEvents
		}
		if seen[event] {
			return "", ErrWebhookEvents
		}
		seen[event] = true
	}
	return strings.Join(events, ","), nil
}

// Qualify every compact subscription. On a binary rollback an older worker
// matches none of these names, so it cannot accidentally send a full payload.
func storedEvents(events string, compact bool) string {
	if !compact {
		return events
	}
	return "compact:" + strings.ReplaceAll(events, ",", ",compact:")
}

func readEvents(events string) (string, bool) {
	if !strings.HasPrefix(events, "compact:") {
		return events, false
	}
	return strings.ReplaceAll(events, "compact:", ""), true
}

// Updates never move a signing key to a new recipient. Changing the endpoint
// requires a new registration. Only a fresh key can be returned to the caller.
func (s *WebhookService) Update(ctx context.Context, id, user string, req models.UpdateWebhookRequest) (*models.Webhook, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var wh models.Webhook
	if err := tx.QueryRowContext(ctx, `SELECT id,user_id,url,events,is_active,created_at FROM webhooks WHERE id=? AND user_id=?`, id, user).
		Scan(&wh.ID, &wh.UserID, &wh.URL, &wh.Events, &wh.IsActive, &wh.CreatedAt); err != nil {
		return nil, err
	}
	wh.Events, wh.Compact = readEvents(wh.Events)
	if req.Events != nil {
		wh.Events, err = validatedEvents(*req.Events)
		if err != nil {
			return nil, err
		}
	}
	if req.IsActive != nil {
		wh.IsActive = *req.IsActive
	}
	if req.Compact != nil {
		if *req.Compact && wh.Events == "" {
			wh.Events = "*"
		}
		wh.Compact = *req.Compact
	}
	if req.Rotate {
		var secret [24]byte
		_, _ = rand.Read(secret[:])
		wh.Secret = hex.EncodeToString(secret[:])
	}
	_, err = tx.ExecContext(ctx, `UPDATE webhooks SET events=?,is_active=?,secret=CASE WHEN ? THEN ? ELSE secret END WHERE id=? AND user_id=?`,
		storedEvents(wh.Events, wh.Compact), wh.IsActive, req.Rotate, wh.Secret, id, user)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &wh, nil
}

type hookBatch struct {
	event, user string
	at          int64
	links       []*models.Link
}

func (s *WebhookService) Dispatch(event string, link *models.Link, user string) {
	s.DispatchLinks(event, []*models.Link{link}, user)
}

// A large import is one queued batch and one subscription query. Never spawn
// one goroutine per recipient per row, or hold a DB cursor during HTTP I/O.
func (s *WebhookService) DispatchLinks(event string, links []*models.Link, user string) {
	if len(links) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closing {
		return
	}
	if s.waiting+len(links) > 2*maxCSVRows {
		log.Printf("[WEBHOOK] Queue full, dropped %d notifications", len(links))
		return
	}
	s.pending = append(s.pending, hookBatch{event, user, time.Now().Unix(), links})
	s.waiting += len(links)
	if s.workers < 6 {
		s.workers++
		s.jobs.Go(s.deliverBatches)
	}
}

// Drain stops intake after HTTP and expiration checks have stopped. Give
// accepted jobs the remaining shutdown budget, then cancel outstanding HTTP
// requests and retry timers. The queue has no on-disk representation.
func (s *WebhookService) Drain(ctx context.Context) error {
	s.mu.Lock()
	s.closing = true
	s.mu.Unlock()
	defer s.stop()
	done := make(chan struct{})
	go func() { s.jobs.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *WebhookService) deliverBatches() {
	for {
		s.mu.Lock()
		if s.lifetime.Err() != nil {
			s.pending = nil
		}
		if len(s.pending) == 0 {
			s.workers--
			s.mu.Unlock()
			return
		}
		batch := s.pending[0]
		s.pending[0] = hookBatch{}
		s.pending = s.pending[1:]
		s.mu.Unlock()
		s.deliverBatch(batch)
		s.mu.Lock()
		s.waiting -= len(batch.links)
		s.mu.Unlock()
	}
}

func (s *WebhookService) deliverBatch(batch hookBatch) {
	hooks, err := s.List(batch.user, false)
	if err != nil {
		return
	}
	for _, wh := range hooks {
		if !wh.IsActive || !isSubscribedToEvent(wh.Events, batch.event) {
			continue
		}
		for _, link := range batch.links {
			if link == nil || link.CreatedBy != batch.user {
				continue
			}
			at := batch.at
			if batch.event == "link.expired" && link.ExpiresAt != nil {
				at = *link.ExpiresAt
			}
			if wh.CreatedAt > at {
				continue
			}
			var data any = link
			if wh.Compact {
				data = map[string]any{"id": link.ID, "slug": link.Slug, "click_count": link.ClickCount}
			}
			body, err := json.Marshal(models.WebhookPayload{Event: batch.event, Timestamp: at, Data: data})
			if err != nil {
				continue
			}
			if !s.deliverWebhook(wh, batch.event, body) {
				break
			}
		}
	}
}

func (s *WebhookService) deliverWebhook(wh models.Webhook, event string, body []byte) bool {
	delivery := models.WebhookDelivery{Event: event}
	deliveryID := uuid.NewString()
	for attempt := 1; attempt <= 3; attempt++ {
		if attempt > 1 {
			select {
			case <-time.After(time.Duration((attempt-1)*(attempt-1)) * 500 * time.Millisecond):
			case <-s.lifetime.Done():
				return false
			}
		}
		// Pausing, changing the payload or revoking cancels queued retries.
		// Fetch the current key just in time, never through List or the UI.
		var secret string
		err := s.db.QueryRowContext(s.lifetime, `SELECT secret FROM webhooks WHERE id=? AND user_id=? AND is_active=1 AND url=? AND events=?`, wh.ID, wh.UserID, wh.URL, storedEvents(wh.Events, wh.Compact)).Scan(&secret)
		if err != nil {
			return false
		}
		delivery.Attempts = attempt
		delivery.Status = 0
		if _, err := s.validateTarget(wh.URL); err != nil {
			break
		}
		req, err := http.NewRequestWithContext(s.lifetime, http.MethodPost, wh.URL, bytes.NewReader(body))
		if err != nil {
			break
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "LinkUp-Webhook/2.0")
		req.Header.Set("X-LinkUp-Event", event)
		req.Header.Set("X-LinkUp-Delivery", deliveryID)
		req.Header.Set("X-LinkUp-Signature", "sha256="+computeHMACSHA256(body, secret))
		resp, err := s.httpClient.Do(req)
		if err != nil {
			if s.lifetime.Err() != nil {
				return false
			}
			continue
		}
		_ = resp.Body.Close()
		delivery.Status = resp.StatusCode
		if resp.StatusCode < 500 && resp.StatusCode != 408 && resp.StatusCode != 429 {
			break
		}
	}
	delivery.At = time.Now().Unix()
	s.mu.Lock()
	if len(s.last) >= 4096 {
		clear(s.last)
	}
	s.last[wh.ID] = delivery
	s.mu.Unlock()
	// Webhook URLs can contain tokens. Do not log the URL or an HTTP error.
	if delivery.Status < 200 || delivery.Status >= 300 {
		log.Printf("[WEBHOOK] Delivery of %s failed (%d)", event, delivery.Status)
	}
	return true
}

// Expiration is a time transition, not an action by the next visitor. Cover
// each elapsed interval once while the process is running. Do not replay old
// expirations after restarts, backups or clock adjustments.
func (s *WebhookService) WatchExpiry(ctx context.Context) {
	from := time.Now().Unix()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if now.Unix() <= from {
				continue
			}
			if err := s.DispatchExpired(ctx, from, now.Unix()); err != nil {
				if ctx.Err() == nil {
					log.Print("[WEBHOOK] Could not read expiration window")
				}
				continue
			}
			from = now.Unix()
		}
	}
}

func (s *WebhookService) DispatchExpired(ctx context.Context, from, to int64) error {
	rows, err := s.db.QueryContext(ctx, `SELECT id,slug,domain,target_url,original_url,title,folder_id,tags,pin_hash,redirect_type,
		expires_at,max_clicks,click_count,last_clicked_at,created_by,is_active,ios_url,android_url,locale_routing,ab_variants,created_at,updated_at
		FROM links l WHERE expires_at>? AND expires_at<=? AND is_active=1 AND (max_clicks IS NULL OR max_clicks<=0 OR max_clicks>click_count)
		AND EXISTS(SELECT 1 FROM webhooks w WHERE w.user_id=l.created_by AND w.is_active=1 AND w.created_at<=l.expires_at)`, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	links, err := scanLinks(rows)
	if err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	users := map[string][]*models.Link{}
	for i := range links {
		user := links[i].CreatedBy
		users[user] = append(users[user], &links[i])
	}
	for user, batch := range users {
		s.DispatchLinks("link.expired", batch, user)
	}
	return nil
}
