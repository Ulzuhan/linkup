package database

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
)

// Retain two complete 90-day windows and today's unfinished UTC bucket.
// This policy only applies to the new breakdown, never to lifetime totals.
const HistoryDays = 180
const DaySeconds = 86400

type SplitWeight struct {
	Name   string `json:"name"`
	Weight int    `json:"weight"`
}

func splitJSON(variants []models.ABVariant) string {
	if len(variants) == 0 {
		return ""
	}
	weights := make([]SplitWeight, len(variants))
	for i, v := range variants {
		weights[i] = SplitWeight{Name: v.Name, Weight: v.Weight}
	}
	encoded, _ := json.Marshal(weights)
	return string(encoded)
}

// Migration does not redistribute lifetime clicks or derive days from last_clicked_at.
// An older binary can still use this database. If it advanced a counter, resume
// complete coverage only for the affected link, leaving all its aggregates intact.
func startMeasurement(tx *sql.Tx) error {
	now := time.Now().Unix()
	rows, err := tx.Query(`SELECT l.id,l.ab_variants,coalesce(s.weights,''),m.accounted IS NOT NULL AND m.accounted<>l.click_count
		FROM links l LEFT JOIN link_measurement m ON m.link_id=l.id
		LEFT JOIN link_splits s ON s.link_id=l.id AND s.ended_at IS NULL
		WHERE s.link_id IS NOT NULL OR l.ab_variants NOT IN ('[]','null','')`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type change struct{ id, weights string }
	var changes []change
	for rows.Next() {
		var id, raw, active string
		var gap bool
		if err := rows.Scan(&id, &raw, &active, &gap); err != nil {
			return err
		}
		var variants []models.ABVariant
		if err := json.Unmarshal([]byte(raw), &variants); err != nil {
			continue
		}
		if weights := splitJSON(variants); weights != active || gap {
			changes = append(changes, change{id, weights})
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, v := range changes {
		if err := replaceSplit(tx, v.id, now, v.weights); err != nil {
			return err
		}
	}
	_, err = tx.Exec(`INSERT INTO link_measurement(link_id,started_at,accounted)
		SELECT l.id,?,l.click_count FROM links l LEFT JOIN link_measurement m ON m.link_id=l.id
		WHERE m.link_id IS NULL OR m.accounted<>l.click_count
		ON CONFLICT(link_id) DO UPDATE SET started_at=excluded.started_at,accounted=excluded.accounted`, now)
	return err
}

// Split changes have a per-link revision, including two edits in the same
// second, or a return to a previous allocation. Store no destination URLs.
func ReplaceSplit(tx *sql.Tx, id string, now int64, variants []models.ABVariant) error {
	return replaceSplit(tx, id, now, splitJSON(variants))
}

func replaceSplit(tx *sql.Tx, id string, now int64, weights string) error {
	if _, err := tx.Exec(`UPDATE link_splits SET ended_at=? WHERE link_id=? AND ended_at IS NULL`, now, id); err != nil {
		return err
	}
	if weights == "" {
		return nil
	}
	_, err := tx.Exec(`INSERT INTO link_splits(link_id,revision,started_at,weights)
		SELECT ?,COALESCE(MAX(revision),0)+1,?,? FROM link_splits WHERE link_id=?`, id, now, weights, id)
	return err
}

// Trim in small, independent writes so housekeeping does not monopolize the
// single SQLite writer. A restart or cancellation can safely interrupt it.
func (db *DB) PruneAnalytics(ctx context.Context, now time.Time) error {
	cutoff := now.UTC().Truncate(24*time.Hour).Unix() - HistoryDays*DaySeconds
	for _, q := range []string{
		`DELETE FROM link_daily_clicks WHERE (link_id,day,revision,variant) IN
		  (SELECT link_id,day,revision,variant FROM link_daily_clicks WHERE day<? LIMIT 500)`,
		`DELETE FROM link_splits WHERE (link_id,revision) IN
		  (SELECT link_id,revision FROM link_splits WHERE ended_at<? LIMIT 500)`,
	} {
		for {
			r, err := db.ExecContext(ctx, q, cutoff)
			if err != nil {
				return err
			}
			n, err := r.RowsAffected()
			if err != nil {
				return err
			}
			if n < 500 {
				break
			}
		}
	}
	return nil
}
