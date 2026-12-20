package services

import (
	"context"
	"database/sql"

	"github.com/Ulzuhan/linkup/internal/models"
)

// Each name identifies a counter within an experiment, not an individual
// visitor. Reusing a retired name starts a fresh counter, so the active split
// remains an honest description of this experiment.
type VariantCount struct {
	Name   string `json:"name"`
	Clicks int    `json:"click_count"`
}

func archiveRemoved(tx *sql.Tx, id string, before, after []models.ABVariant) error {
	active := make(map[string]bool, len(after))
	for _, v := range after {
		active[v.Name] = true
	}
	for _, v := range before {
		if active[v.Name] || v.ClickCount == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO link_variant_history(link_id,name,click_count) VALUES (?,?,?)
   ON CONFLICT(link_id,name) DO UPDATE SET click_count=click_count+excluded.click_count`,
			id, v.Name, v.ClickCount); err != nil {
			return err
		}
	}
	return nil
}

// Use the page's own read transaction. Avoid both an extra query for each
// link and a second snapshot that could count a retired variant twice.
func archivedCounts(ctx context.Context, tx *sql.Tx, user, ids string) (map[string][]VariantCount, error) {
	rows, err := tx.QueryContext(ctx, `SELECT h.link_id,h.name,h.click_count
 FROM json_each(?) ids CROSS JOIN links l ON l.id=ids.value
 CROSS JOIN link_variant_history h ON h.link_id=l.id
 WHERE l.created_by=? ORDER BY ids.key,h.name`, ids, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]VariantCount{}
	for rows.Next() {
		var id string
		var v VariantCount
		if err := rows.Scan(&id, &v.Name, &v.Clicks); err != nil {
			return nil, err
		}
		out[id] = append(out[id], v)
	}
	return out, rows.Err()
}
