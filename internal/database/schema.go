package database

import "fmt"

func (db *DB) Migrate() error {
	queries := []string{
		`CREATE TABLE IF NOT EXISTS oidc_sessions (
			id TEXT PRIMARY KEY, subject TEXT NOT NULL, sid TEXT NOT NULL,
			username TEXT NOT NULL, access_token TEXT NOT NULL, expires_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_oidc_sessions_subject ON oidc_sessions(subject);`,
		`CREATE INDEX IF NOT EXISTS idx_oidc_sessions_username ON oidc_sessions(username);`,
		`CREATE INDEX IF NOT EXISTS idx_oidc_sessions_expiry ON oidc_sessions(expires_at);`,
		`CREATE TABLE IF NOT EXISTS oidc_logout_jtis (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);`,
		`CREATE TABLE IF NOT EXISTS links (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL,
			domain TEXT NOT NULL DEFAULT '',
			target_url TEXT NOT NULL,
			original_url TEXT NOT NULL,
			title TEXT NOT NULL DEFAULT '',
			folder_id TEXT,
			tags TEXT NOT NULL DEFAULT '[]',
			pin_hash TEXT NOT NULL DEFAULT '',
			redirect_type INTEGER NOT NULL DEFAULT 302,
			expires_at INTEGER,
			max_clicks INTEGER,
			click_count INTEGER NOT NULL DEFAULT 0,
			last_clicked_at INTEGER,
			created_by TEXT NOT NULL DEFAULT '',
			is_active INTEGER NOT NULL DEFAULT 1,
			ios_url TEXT NOT NULL DEFAULT '',
			android_url TEXT NOT NULL DEFAULT '',
			locale_routing TEXT NOT NULL DEFAULT '{}',
			ab_variants TEXT NOT NULL DEFAULT '[]',
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_links_domain_slug ON links(domain, slug);`,
		`CREATE INDEX IF NOT EXISTS idx_links_created_by ON links(created_by);`,
		`CREATE INDEX IF NOT EXISTS idx_links_folder_id ON links(folder_id);`,
		`CREATE INDEX IF NOT EXISTS idx_links_expires_at ON links(expires_at);`,

		// Personal presentation metadata only. An older binary can continue to
		// use the same links table and deleting a link also removes its stars.
		`CREATE TABLE IF NOT EXISTS link_favorites (
			link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
			user_id TEXT NOT NULL,
			PRIMARY KEY (link_id, user_id)
		) WITHOUT ROWID;`,

		// Retiring an experiment must not erase its aggregate clicks. This table
		// never participates in routing. Older binaries can keep using links.
		`CREATE TABLE IF NOT EXISTS link_variant_history (
			link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			click_count INTEGER NOT NULL CHECK (click_count > 0 AND typeof(click_count) = 'integer'),
			PRIMARY KEY (link_id, name)
		) WITHOUT ROWID;`,

		// Analytics is additive. Existing totals, timestamps and archived
		// names stay on their original rows, including across a binary return.
		`CREATE TABLE IF NOT EXISTS link_measurement (
			link_id TEXT PRIMARY KEY REFERENCES links(id) ON DELETE CASCADE,
			started_at INTEGER NOT NULL,
			accounted INTEGER NOT NULL
		) WITHOUT ROWID;`,
		`CREATE TABLE IF NOT EXISTS link_splits (
			link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
			revision INTEGER NOT NULL CHECK (revision > 0),
			started_at INTEGER NOT NULL,
			ended_at INTEGER,
			weights TEXT NOT NULL,
			PRIMARY KEY (link_id, revision)
		) WITHOUT ROWID;`,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_link_splits_active ON link_splits(link_id) WHERE ended_at IS NULL;`,
		`CREATE TABLE IF NOT EXISTS link_daily_clicks (
			link_id TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
			day INTEGER NOT NULL CHECK (day % 86400 = 0),
			revision INTEGER NOT NULL,
			variant TEXT NOT NULL,
			click_count INTEGER NOT NULL CHECK (click_count > 0 AND typeof(click_count) = 'integer'),
			CHECK ((revision = 0 AND variant = '') OR (revision > 0 AND variant <> '')),
			PRIMARY KEY (link_id, day, revision, variant)
		) WITHOUT ROWID;`,
		`CREATE INDEX IF NOT EXISTS idx_link_daily_retention ON link_daily_clicks(day);`,

		`CREATE TABLE IF NOT EXISTS blocked_domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			domain TEXT UNIQUE NOT NULL,
			reason TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_blocked_domains_domain ON blocked_domains(domain);`,

		`CREATE TABLE IF NOT EXISTS custom_domains (
			id TEXT PRIMARY KEY,
			domain TEXT UNIQUE NOT NULL,
			created_by TEXT NOT NULL,
			is_verified INTEGER NOT NULL DEFAULT 1,
			created_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_custom_domains_user ON custom_domains(created_by);`,

		`CREATE TABLE IF NOT EXISTS folders (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			color TEXT NOT NULL DEFAULT '#06b6d4',
			created_by TEXT NOT NULL,
			created_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(created_by);`,

		`CREATE TABLE IF NOT EXISTS api_keys (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL,
			name TEXT NOT NULL,
			key_prefix TEXT NOT NULL,
			key_hash TEXT NOT NULL,
			last_used_at INTEGER,
			created_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);`,
		`CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);`,

		`CREATE TABLE IF NOT EXISTS webhooks (
			id TEXT PRIMARY KEY,
			user_id TEXT NOT NULL,
			url TEXT NOT NULL,
			secret TEXT NOT NULL DEFAULT '',
			events TEXT NOT NULL DEFAULT '',
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_webhooks_user ON webhooks(user_id);`,
	}

	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, query := range append(queries, webhookStorage...) {
		if _, err := tx.Exec(query); err != nil {
			return fmt.Errorf("migration query failed (%s): %w", query, err)
		}
	}

	if err := startMeasurement(tx); err != nil {
		return fmt.Errorf("start daily counts: %w", err)
	}
	return tx.Commit()
}
