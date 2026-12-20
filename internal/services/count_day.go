package services

import (
	"context"
	"database/sql"
	"errors"

	"github.com/Ulzuhan/linkup/internal/database"
)

// Called only after the guarded UPDATE has admitted this redirect. Both
// statements share its write lock. PIN and ordinary routes have revision 0.
func countDay(ctx context.Context, tx *sql.Tx, id string, now int64, assigned string, total int) error {
	// Every link has a measurement checkpoint from migration or creation.
	// Advance it without touching the coverage date.
	r, err := tx.ExecContext(ctx, `UPDATE link_measurement SET accounted=? WHERE link_id=?`, total, id)
	if err != nil {
		return err
	}
	if n, err := r.RowsAffected(); err != nil || n != 1 {
		return errors.New("missing analytics checkpoint")
	}

	const insert = `INSERT INTO link_daily_clicks(link_id,day,revision,variant,click_count) `
	const upsert = ` ON CONFLICT(link_id,day,revision,variant) DO UPDATE SET click_count=click_count+1`
	day := now - now%database.DaySeconds
	if assigned == "" {
		_, err = tx.ExecContext(ctx, insert+`VALUES(?,?,0,'',1)`+upsert, id, day)
	} else {
		_, err = tx.ExecContext(ctx, insert+`VALUES(?,?,(SELECT revision FROM link_splits WHERE link_id=? AND ended_at IS NULL),?,1)`+upsert, id, day, id, assigned)
	}
	return err
}
