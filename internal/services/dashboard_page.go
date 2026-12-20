package services

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/Ulzuhan/linkup/internal/models"
)

// The server-rendered fallback is on the critical path of every library
// visit, even in browsers that discard its noscript element. Only fetch
// destinations and rules for the visible page. Keep admin API scope separate.
type DashboardPage struct {
	Links                               []models.Link
	Folders                             []LibraryFolder
	FolderCounts                        map[string]int
	Total, Clicks, Filtered, Page, Last int
}

func (s *LinkService) DashboardPage(ctx context.Context, user, folder, tag string, page int) (DashboardPage, error) {
	const size = 25
	var out DashboardPage
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	folders, _, err := libraryFolders(ctx, tx, user)
	if err != nil {
		return out, err
	}
	out.Folders = folders[1:]
	out.FolderCounts = map[string]int{}
	counts, err := tx.QueryContext(ctx, `SELECT ifnull(folder_id,''),count(*),sum(click_count) FROM links WHERE created_by=? GROUP BY folder_id`, user)
	if err != nil {
		return out, err
	}
	defer counts.Close()
	for counts.Next() {
		var id string
		var count int
		var clicks int
		if err := counts.Scan(&id, &count, &clicks); err != nil {
			return out, err
		}
		out.Total += count
		out.Clicks += clicks
		out.FolderCounts[id] = count
	}
	if err := counts.Err(); err != nil {
		return out, err
	}
	out.Filtered = out.Total
	where := " WHERE created_by=?"
	args := []any{user}
	if folder != "" {
		where += " AND folder_id=?"
		args = append(args, folder)
		out.Filtered = out.FolderCounts[folder]
	}
	if tag != "" {
		// Keep the existing Unicode comparison for the no-script tag filter.
		rows, err := tx.QueryContext(ctx, "SELECT id,tags FROM links"+where, args...)
		if err != nil {
			return out, err
		}
		defer rows.Close()
		ids := []string{}
		for rows.Next() {
			var id, raw string
			if err := rows.Scan(&id, &raw); err != nil {
				return out, err
			}
			var tags []string
			_ = json.Unmarshal([]byte(raw), &tags)
			for _, v := range tags {
				if strings.EqualFold(tag, v) {
					ids = append(ids, id)
					break
				}
			}
		}
		if err := rows.Err(); err != nil {
			return out, err
		}
		out.Filtered = len(ids)
		data, _ := json.Marshal(ids)
		where += " AND id IN (SELECT value FROM json_each(?))"
		args = append(args, string(data))
	}
	out.Last = max(1, (out.Filtered+size-1)/size)
	out.Page = min(max(page, 1), out.Last)
	if out.Filtered == 0 {
		return out, nil
	}
	args = append(args, size, (out.Page-1)*size)
	rows, err := tx.QueryContext(ctx, `SELECT id,slug,domain,target_url,'',title,folder_id,tags,CASE WHEN pin_hash<>'' THEN 'set' ELSE '' END,redirect_type,
		expires_at,max_clicks,click_count,last_clicked_at,created_by,is_active,ios_url,android_url,'{}',ab_variants,created_at,updated_at
		FROM links`+where+" ORDER BY created_at DESC,rowid ASC LIMIT ? OFFSET ?", args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	out.Links, err = scanLinks(rows)
	if err != nil {
		return out, err
	}
	return out, rows.Err()
}
