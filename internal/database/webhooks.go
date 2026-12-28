package database

// The queue is additive. The guards also run when the previous release writes
// the database during an image return. A later resume cannot undo a cancellation.
var webhookStorage = []string{
	`CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT NOT NULL PRIMARY KEY,
    webhook_id TEXT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
    event TEXT NOT NULL,
    event_key TEXT NOT NULL,
    payload BLOB,
    state TEXT NOT NULL CHECK(state IN ('pending','sending','delivered','failed','expired','cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
    status INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    next_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    CHECK((state IN ('pending','sending')) = (payload IS NOT NULL)),
    UNIQUE(webhook_id,event,event_key)
 );`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_due ON webhook_deliveries(next_at) WHERE state='pending';`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_live ON webhook_deliveries(webhook_id,next_at) WHERE payload IS NOT NULL;`,
	`CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_sender ON webhook_deliveries(webhook_id) WHERE state='sending';`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_deadline ON webhook_deliveries(expires_at) WHERE payload IS NOT NULL;`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_result ON webhook_deliveries(webhook_id,updated_at DESC);`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_prune ON webhook_deliveries(updated_at) WHERE payload IS NULL;`,
	`CREATE INDEX IF NOT EXISTS idx_webhook_bytes ON webhook_deliveries(length(payload)) WHERE payload IS NOT NULL;`,
	`CREATE TABLE IF NOT EXISTS webhook_limits (
   webhook_id TEXT NOT NULL PRIMARY KEY REFERENCES webhooks(id) ON DELETE CASCADE,
   changed_at INTEGER NOT NULL DEFAULT 0,
   dropped INTEGER NOT NULL DEFAULT 0,
   dropped_at INTEGER NOT NULL DEFAULT 0
 );`,
	`CREATE TRIGGER IF NOT EXISTS invalidate_webhook_deliveries
   AFTER UPDATE OF user_id,url,secret,events,is_active ON webhooks
   WHEN OLD.user_id IS NOT NEW.user_id OR OLD.url IS NOT NEW.url OR OLD.secret IS NOT NEW.secret
     OR OLD.events IS NOT NEW.events OR OLD.is_active IS NOT NEW.is_active
   BEGIN
     DELETE FROM webhook_deliveries WHERE webhook_id=OLD.id AND OLD.user_id IS NOT NEW.user_id;
     UPDATE webhook_deliveries SET payload=NULL,state='cancelled',updated_at=unixepoch(),next_at=0
       WHERE webhook_id=OLD.id AND payload IS NOT NULL;
     INSERT INTO webhook_limits(webhook_id,changed_at) VALUES(NEW.id,unixepoch())
       ON CONFLICT(webhook_id) DO UPDATE SET changed_at=excluded.changed_at,dropped=0,dropped_at=0;
   END;`,
	// Start once at migration so the first installation never backfills historical expiries.
	`CREATE TABLE IF NOT EXISTS webhook_expiry_window (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), through_at INTEGER NOT NULL
 );`,
	`INSERT OR IGNORE INTO webhook_expiry_window(singleton,through_at) VALUES(1,unixepoch());`,
}
