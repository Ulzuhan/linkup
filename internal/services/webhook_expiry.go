package services

import (
	"context"
	"database/sql"
	"log"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
)

// A restart resumes the last *committed* window. Only expirations still
// eligible for a delivery can be recovered, never a historical first import.
func (s *WebhookService) WatchExpiry(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		if err := s.expiryWindow(ctx, time.Now().Unix()); err != nil && ctx.Err() == nil {
			log.Print("[WEBHOOK] Could not advance expiration window")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *WebhookService) expiryWindow(ctx context.Context, to int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = expireDeliveries(ctx, tx, to); err != nil {
		return err
	}
	var from int64
	if err = tx.QueryRowContext(ctx, `SELECT through_at FROM webhook_expiry_window WHERE singleton=1`).Scan(&from); err != nil {
		return err
	}
	if to > from {
		if err = s.queueExpired(ctx, tx, max(from, to-webhookTTL), to); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE webhook_expiry_window SET through_at=? WHERE singleton=1`, to); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.wakeUp()
	return nil
}

func (s *WebhookService) DispatchExpired(ctx context.Context, from, to int64) error {
	if to <= from {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = reserveWriter(ctx, tx); err != nil {
		return err
	}
	if err = s.queueExpired(ctx, tx, max(from, time.Now().Unix()-webhookTTL), to); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.wakeUp()
	return nil
}

func (s *WebhookService) queueExpired(ctx context.Context, tx *sql.Tx, from, to int64) error {
	// Bound memory even when a large import expires all at once.
	after := ""
	from++
	for {
		rows, err := tx.QueryContext(ctx, `SELECT id,slug,domain,target_url,original_url,title,folder_id,tags,pin_hash,redirect_type,
  expires_at,max_clicks,click_count,last_clicked_at,created_by,is_active,ios_url,android_url,locale_routing,ab_variants,created_at,updated_at
  FROM links l WHERE (expires_at,id)>(?,?) AND expires_at<=? AND is_active=1
    AND (max_clicks IS NULL OR max_clicks<=0 OR max_clicks>click_count)
    AND EXISTS(SELECT 1 FROM webhooks w WHERE w.user_id=l.created_by AND w.is_active=1 AND w.created_at<=l.expires_at)
  ORDER BY expires_at,id LIMIT 256`, from, after, to)
		if err != nil {
			return err
		}
		links, err := scanLinks(rows)
		rows.Close()
		if err != nil {
			return err
		}
		if err = rows.Err(); err != nil {
			return err
		}
		users := map[string][]*models.Link{}
		for i := range links {
			u := links[i].CreatedBy
			users[u] = append(users[u], &links[i])
		}
		for user, batch := range users {
			if _, err = s.enqueue(ctx, tx, "link.expired", user, batch); err != nil {
				return err
			}
		}
		if len(links) < 256 {
			return nil
		}
		last := links[len(links)-1]
		from, after = *last.ExpiresAt, last.ID
	}
}
