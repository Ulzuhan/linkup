package services

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	maxWebhookAttempts = 3
	maxSenders         = 6
)

// Resume runs once, before serving requests on the single writer. An attempt
// whose acknowledgement may have been lost still counts against the budget.
// Its next request reuses the exact bytes and ID. Never rewind completed work.
func (s *WebhookService) Resume(ctx context.Context) error {
	// Only startup may reclaim "sending". A second call while this process is
	// alive must not steal a request that is currently at the receiver.
	s.mu.Lock()
	if s.started {
		s.mu.Unlock()
		return nil
	}
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	if err = expireDeliveries(ctx, tx, now); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE webhook_deliveries SET
  state=CASE WHEN attempts>=? THEN 'failed' ELSE 'pending' END,
  payload=CASE WHEN attempts>=? THEN NULL ELSE payload END,
  next_at=CASE WHEN attempts>=? THEN 0 ELSE ? END,updated_at=?,status=0
  WHERE state='sending'`, maxWebhookAttempts, maxWebhookAttempts, maxWebhookAttempts, now, now); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.wakeLocked()
	return nil
}

func expireDeliveries(ctx context.Context, tx *sql.Tx, now int64) error {
	if _, err := tx.ExecContext(ctx, `UPDATE webhook_deliveries SET state='expired',payload=NULL,next_at=0,updated_at=?
  WHERE payload IS NOT NULL AND expires_at<=?`, now, now); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM webhook_deliveries WHERE payload IS NULL AND updated_at<=?`, now-webhookTTL)
	return err
}

func (s *WebhookService) wakeUp() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.wakeLocked()
}

func (s *WebhookService) wakeLocked() {
	s.started = true
	select {
	case <-s.halt:
		return
	default:
	}
	if !s.running {
		s.running = true
		s.jobs.Go(s.run)
		return
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Drain waits only for active requests. Future retries are durable and never
// need to hold shutdown open. A forced stop leaves their attempt reserved.
func (s *WebhookService) Drain(ctx context.Context) error {
	s.mu.Lock()
	select {
	case <-s.halt:
	default:
		close(s.halt)
	}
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

// When a receiver has thousands of waiting events, do not walk all its rows
// for each spare worker. Seek to the head of each free queue instead.
const nextAvailableWebhook = `SELECT d.id,d.next_at FROM webhooks w CROSS JOIN webhook_deliveries d
 WHERE w.is_active=1 AND NOT EXISTS(SELECT 1 FROM webhook_deliveries busy WHERE busy.webhook_id=w.id AND busy.state='sending')
 AND d.rowid=(SELECT rowid FROM webhook_deliveries WHERE webhook_id=w.id AND payload IS NOT NULL ORDER BY next_at,rowid LIMIT 1)
 ORDER BY d.next_at,d.rowid LIMIT 1`

const nextWebhook = `SELECT id,next_at FROM webhook_deliveries WHERE state='pending' ORDER BY next_at,rowid LIMIT 1`

func (s *WebhookService) run() {
	complete := make(chan struct{}, maxSenders)
	active := 0
	defer func() {
		for ; active > 0; active-- {
			<-complete
		}
	}()
	for {
		select {
		case <-s.halt:
			return
		default:
		}
		var timer <-chan time.Time
		if active < maxSenders {
			var id string
			var due int64
			query := nextWebhook
			if active > 0 {
				query = nextAvailableWebhook
			}
			err := s.db.QueryRowContext(s.lifetime, query).Scan(&id, &due)
			switch {
			case errors.Is(err, sql.ErrNoRows):
				if active == 0 {
					// Serialize the final empty read with wakeUp to avoid a lost commit.
					s.mu.Lock()
					select {
					case <-s.wake:
						s.mu.Unlock()
						continue
					default:
						s.running = false
						s.mu.Unlock()
						return
					}
				}
			case err != nil:
				if s.lifetime.Err() != nil {
					return
				}
				log.Print("[WEBHOOK] Could not read delivery queue")
				timer = time.After(time.Second)
			case due > time.Now().Unix():
				timer = time.After(time.Until(time.Unix(due, 0)))
			default:
				// Reserve before POST. The partial unique index also serializes a single
				// destination without making a slow receiver wait in front of others.
				res, err := s.db.ExecContext(s.lifetime, `UPDATE webhook_deliveries SET state='sending',attempts=attempts+1,updated_at=unixepoch()
     WHERE id=? AND state='pending' AND attempts<? AND expires_at>unixepoch() AND next_at<=unixepoch()`, id, maxWebhookAttempts)
				if err != nil {
					log.Print("[WEBHOOK] Could not reserve delivery")
					timer = time.After(time.Second)
				} else if n, _ := res.RowsAffected(); n == 1 {
					active++
					go func() { defer func() { complete <- struct{}{} }(); s.send(id) }()
					continue
				} else {
					if _, err := s.db.ExecContext(s.lifetime, `UPDATE webhook_deliveries
       SET state=CASE WHEN expires_at<=unixepoch() THEN 'expired' ELSE 'failed' END,payload=NULL,next_at=0,updated_at=unixepoch()
       WHERE id=? AND state='pending' AND (expires_at<=unixepoch() OR attempts>=?)`, id, maxWebhookAttempts); err == nil {
						continue
					}
					timer = time.After(time.Second)
				}
			}
		}
		select {
		case <-s.halt:
			return
		case <-timer:
		case <-s.wake:
		case <-complete:
			active--
		}
	}
}

type inflightRequest struct {
	hook   string
	cancel context.CancelFunc
}

// Called only after the durable cancellation commits, holding gate.
func (s *WebhookService) cancelLocked(hook string) {
	for _, r := range s.inflight {
		if r.hook == hook {
			r.cancel()
		}
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

type attempt struct {
	id, event string
	attempts  int
	expires   int64
}

func (s *WebhookService) send(id string) {
	var h recipient
	var payload []byte
	a := attempt{id: id}
	for {
		err := s.db.QueryRowContext(s.lifetime, `SELECT d.event,d.attempts,d.expires_at,d.payload,
  w.id,w.user_id,w.url,w.secret,w.events,w.created_at
  FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id
  WHERE d.id=? AND d.state='sending' AND w.is_active=1`, id).
			Scan(&a.event, &a.attempts, &a.expires, &payload, &h.id, &h.user, &h.url, &h.secret, &h.events, &h.created)
		if err == nil {
			break
		}
		if errors.Is(err, sql.ErrNoRows) || !s.retryStorage("read reserved delivery") {
			return
		}
	}
	aead, err := s.envelope(h)
	if err != nil {
		s.finish(a, 0, "failed", 0)
		return
	}
	body, err := aead.Open(nil, nil, payload, h.binding(id, a.event, a.expires))
	if err != nil {
		s.finish(a, 0, "failed", 0)
		return
	}
	if time.Now().Unix() >= a.expires {
		s.finish(a, 0, "expired", 0)
		return
	}
	// Keep DNS and HTTP outside SQLite transactions and outside the mutation
	// gate. Check current eligibility again after resolving the destination.
	parsed, err := s.validateTarget(h.url)
	if errors.Is(err, errTemporaryResolution) {
		s.retry(a, 0, "")
		return
	}
	if err != nil || parsed.User != nil || parsed.Fragment != "" {
		s.finish(a, 0, "failed", 0)
		return
	}
	ctx, cancel := context.WithDeadline(s.lifetime, time.Unix(a.expires, 0))
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, h.url, bytes.NewReader(body))
	if err != nil {
		s.finish(a, 0, "failed", 0)
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "LinkUp-Webhook/2.0")
	req.Header.Set("X-LinkUp-Event", a.event)
	req.Header.Set("X-LinkUp-Delivery", id)
	req.Header.Set("X-LinkUp-Signature", "sha256="+computeHMACSHA256(body, h.secret))

	s.gate.Lock()
	var allowed int
	err = s.db.QueryRowContext(ctx, `SELECT 1 FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id
  WHERE d.id=? AND d.state='sending' AND d.attempts=? AND d.expires_at>unixepoch()
    AND w.id=? AND w.is_active=1 AND w.user_id=? AND w.url=? AND w.events=? AND w.secret=?`,
		id, a.attempts, h.id, h.user, h.url, h.events, h.secret).Scan(&allowed)
	if err == nil {
		s.inflight[id] = inflightRequest{h.id, cancel}
	}
	s.gate.Unlock()
	if err != nil {
		switch {
		case s.lifetime.Err() != nil:
			return
		case time.Now().Unix() >= a.expires:
			s.finish(a, 0, "expired", 0)
		case errors.Is(err, sql.ErrNoRows):
			s.finish(a, 0, "cancelled", 0)
		default:
			s.retry(a, 0, "")
		}
		return
	}
	resp, err := s.httpClient.Do(req)
	status := 0
	retryAfter := ""
	if err == nil {
		status = resp.StatusCode
		retryAfter = resp.Header.Get("Retry-After")
		_ = resp.Body.Close()
	}
	s.gate.Lock()
	delete(s.inflight, id)
	s.gate.Unlock()
	if s.lifetime.Err() != nil {
		return
	}
	switch {
	case status >= 200 && status < 300:
		s.finish(a, status, "delivered", 0)
	case time.Now().Unix() >= a.expires:
		s.finish(a, status, "expired", 0)
	case status == 0 || status == 408 || status == 429 || (status >= 500 && status < 600):
		s.retry(a, status, retryAfter)
	default:
		s.finish(a, status, "failed", 0)
	}
}

func (s *WebhookService) retry(a attempt, status int, header string) {
	if a.attempts >= maxWebhookAttempts {
		s.finish(a, status, "failed", 0)
		return
	}
	s.finish(a, status, "pending", min(a.expires, nextWebhookAttempt(time.Now(), a.attempts, header)))
}

func nextWebhookAttempt(now time.Time, attempt int, header string) int64 {
	// Store whole Unix seconds and round up, including server-requested delays.
	delay := int64(1)
	if attempt >= 2 {
		delay = 30
	}
	header = strings.TrimSpace(header)
	base := now.Add(time.Second - time.Nanosecond).Unix()
	if seconds, err := strconv.ParseUint(header, 10, 64); err == nil || errors.Is(err, strconv.ErrRange) {
		delay = max(delay, int64(min(seconds, webhookTTL)))
	} else if at, err := http.ParseTime(header); err == nil {
		return max(base+delay, at.Unix())
	}
	return base + delay
}

func (s *WebhookService) finish(a attempt, status int, state string, next int64) {
	// An acknowledgement can race a pause after the recipient has already
	// accepted the POST. Record that fact, but never revive a cancelled retry,
	// overwrite another attempt or recreate anything after deletion.
	for {
		_, err := s.db.ExecContext(s.lifetime, `UPDATE webhook_deliveries SET state=?,status=?,next_at=?,updated_at=unixepoch(),
  payload=CASE WHEN ?='pending' THEN payload ELSE NULL END
  WHERE id=? AND attempts=? AND (state='sending' OR (state='cancelled' AND ?='delivered'))`, state, status, next, state, a.id, a.attempts, state)
		if err == nil || !s.retryStorage("save delivery outcome") {
			return
		}
	}
}

// Keep the existing reservation and its actual response while SQLite is
// temporarily unavailable. A failed acknowledgement write is not a reason
// to POST again. On shutdown Resume will handle the unresolved reservation.
func (s *WebhookService) retryStorage(operation string) bool {
	select {
	case <-s.halt:
		return false
	case <-s.lifetime.Done():
		return false
	case <-time.After(time.Second):
		log.Print("[WEBHOOK] Retrying storage operation: ", operation)
		return true
	}
}
