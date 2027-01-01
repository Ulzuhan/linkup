package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"slices"
	"strings"

	"github.com/Ulzuhan/linkup/internal/models"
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
	s.gate.Lock()
	defer s.gate.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Obtain the writer before reading to avoid a deferred SQLite
	// transaction losing a race with a worker acknowledging a delivery.
	if err = reserveWriter(ctx, tx); err != nil {
		return nil, err
	}
	var wh models.Webhook
	if err := tx.QueryRowContext(ctx, `SELECT id,user_id,url,events,is_active,created_at FROM webhooks WHERE id=? AND user_id=?`, id, user).
		Scan(&wh.ID, &wh.UserID, &wh.URL, &wh.Events, &wh.IsActive, &wh.CreatedAt); err != nil {
		return nil, err
	}
	oldEvents, oldActive := wh.Events, wh.IsActive
	wh.Events, wh.Compact = readEvents(wh.Events)
	if req.Events != nil {
		events, err := validatedEvents(*req.Events)
		if err != nil {
			return nil, err
		}
		// Saving the same selection in another order is not a revocation.
		old, fresh := strings.Split(wh.Events, ","), strings.Split(events, ",")
		slices.Sort(old)
		slices.Sort(fresh)
		if !slices.Equal(old, fresh) {
			wh.Events = events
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
	if req.Rotate || oldActive != wh.IsActive || oldEvents != storedEvents(wh.Events, wh.Compact) {
		s.cancelLocked(id)
	}
	return &wh, nil
}
