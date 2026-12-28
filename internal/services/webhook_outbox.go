package services

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"log"
	"strconv"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/google/uuid"
)

const (
	webhookTTL      = 24 * 60 * 60
	maxWebhookQueue = 2 * maxCSVRows
	maxWebhookBytes = 64 << 20
)

type recipient struct {
	id, user, url, secret, events string
	created, changed              int64
}

// Bind the exact signed bytes to one delivery and one subscription. Do not
// copy the destination, signing secret, request headers or visitor data to the queue.
func (s *WebhookService) envelope(h recipient) (cipher.AEAD, error) {
	key := s.key
	if len(key) == 0 {
		key = []byte(h.secret)
	}
	k, err := hkdf.Key(sha256.New, key, nil, "linkup/webhook/outbox/v1/"+h.id, 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
func (h recipient) binding(id, event string, expires int64) []byte {
	b, _ := json.Marshal([]any{h.id, h.user, h.url, h.secret, h.events, h.created, id, event, expires})
	return b
}

// A single logical transition must not produce another delivery when an
// expiration window overlaps or a completed dispatch is seen twice. A new
// budget on the same link may be spent again at a different count.
func eventKey(event string, link *models.Link, at int64) string {
	key := link.ID
	if key == "" {
		return uuid.NewString()
	}
	switch event {
	case "link.expired":
		key += "/" + strconv.FormatInt(at, 10)
	case "link.self_destructed":
		key += "/" + strconv.Itoa(link.ClickCount)
	}
	return key
}

func (s *WebhookService) enqueue(ctx context.Context, tx *sql.Tx, event, user string, links []*models.Link) (bool, error) {
	if s == nil || len(links) == 0 {
		return false, nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT w.id,w.user_id,w.url,w.secret,w.events,w.created_at,coalesce(l.changed_at,0)
 FROM webhooks w LEFT JOIN webhook_limits l ON l.webhook_id=w.id
 WHERE w.user_id=? AND w.is_active=1 ORDER BY w.rowid`, user)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	var hooks []recipient
	for rows.Next() {
		var h recipient
		if err := rows.Scan(&h.id, &h.user, &h.url, &h.secret, &h.events, &h.created, &h.changed); err != nil {
			return false, err
		}
		events, _ := readEvents(h.events)
		if isSubscribedToEvent(events, event) {
			hooks = append(hooks, h)
		}
	}
	if err := rows.Err(); err != nil {
		return false, err
	}
	if len(hooks) == 0 {
		return false, nil
	}
	var count, used int
	if err = tx.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(length(payload)),0) FROM webhook_deliveries WHERE payload IS NOT NULL`).Scan(&count, &used); err != nil {
		return false, err
	}
	insert, err := tx.PrepareContext(ctx, `INSERT INTO webhook_deliveries(id,webhook_id,event,event_key,payload,state,created_at,updated_at,next_at,expires_at)
 VALUES(?,?,?,?,?,'pending',?,?,?,?) ON CONFLICT(webhook_id,event,event_key) DO NOTHING`)
	if err != nil {
		return false, err
	}
	defer insert.Close()
	now := time.Now().Unix()
	queued := false
	for _, h := range hooks {
		aead, err := s.envelope(h)
		if err != nil {
			return false, err
		}
		_, compact := readEvents(h.events)
		skipped := 0
		for _, link := range links {
			if link == nil || link.CreatedBy != user {
				continue
			}
			at := now
			if event == "link.expired" && link.ExpiresAt != nil {
				at = *link.ExpiresAt
				// An endpoint edited or unpaused after the event is a new audience.
				if h.created >= at || h.changed >= at || at <= now-webhookTTL {
					continue
				}
			}
			if h.created > at {
				continue
			}
			if count >= maxWebhookQueue || used >= maxWebhookBytes {
				skipped++
				continue
			}
			var data any = link
			if compact {
				data = map[string]any{"id": link.ID, "slug": link.Slug, "click_count": link.ClickCount}
			}
			body, err := json.Marshal(models.WebhookPayload{Event: event, Timestamp: at, Data: data})
			if err != nil {
				return false, err
			}
			if used+len(body)+aead.Overhead() > maxWebhookBytes {
				skipped++
				continue
			}
			id := uuid.NewString()
			expires := min(at, now) + webhookTTL
			payload := aead.Seal(nil, nil, body, h.binding(id, event, expires))
			res, err := insert.ExecContext(ctx, id, h.id, event, eventKey(event, link, at), payload, now, now, now, expires)
			if err != nil {
				return false, err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return false, err
			}
			if n > 0 {
				queued = true
				count++
				used += len(payload)
			}
		}
		if skipped > 0 {
			// A receiver outage must not disable redirects. Make saturation visible
			// instead of growing the volume indefinitely or claiming success.
			_, err = tx.ExecContext(ctx, `INSERT INTO webhook_limits(webhook_id,dropped,dropped_at)
    VALUES(?,?,?) ON CONFLICT(webhook_id) DO UPDATE SET dropped=dropped+excluded.dropped,dropped_at=excluded.dropped_at`, h.id, skipped, now)
			if err != nil {
				return false, err
			}
		}
	}
	return queued, nil
}

// The link mutation and its notifications share one commit. No network calls,
// DNS queries or sleeps may run inside this transaction.
func (s *WebhookService) commit(ctx context.Context, tx *sql.Tx, event, user string, links []*models.Link) error {
	queued, err := s.enqueue(ctx, tx, event, user, links)
	if err != nil {
		return err
	}
	if err = tx.Commit(); err == nil && queued {
		s.wakeUp()
	}
	return err
}

// SQLite transactions that inspect a snapshot before writing must reserve
// the writer first. Otherwise a concurrent acknowledgement can invalidate
// their snapshot before the first write, regardless of busy_timeout.
func reserveWriter(ctx context.Context, tx *sql.Tx) error {
	_, err := tx.ExecContext(ctx, `UPDATE webhooks SET is_active=is_active WHERE 0`)
	return err
}

func (s *WebhookService) Dispatch(event string, link *models.Link, user string) {
	s.DispatchLinks(event, []*models.Link{link}, user)
}

// Standalone callers without a link transaction still persist before sending.
func (s *WebhookService) DispatchLinks(event string, links []*models.Link, user string) {
	if len(links) == 0 {
		return
	}
	if _, err := validatedEvents([]string{event}); err != nil || event == "*" {
		return
	}
	ctx := s.lifetime
	tx, err := s.db.BeginTx(ctx, nil)
	if err == nil {
		defer tx.Rollback()
		if err = reserveWriter(ctx, tx); err == nil {
			err = s.commit(ctx, tx, event, user, links)
		}
	}
	if err != nil && ctx.Err() == nil {
		log.Print("[WEBHOOK] Could not queue notifications")
	}
}
