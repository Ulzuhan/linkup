package services

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/Ulzuhan/linkup/internal/database"
)

// An analytics response is one owner's snapshot. Only short addresses, titles
// and aggregates go to the browser, even if the session belongs to an admin.
type AnalyticsQuery struct {
	Scope, LinkID, DefaultDomain string
	Days                         int
}

type AnalyticsReport struct {
	Today       int64            `json:"today"`
	TodayClicks int              `json:"todayClicks"`
	FirstDay    int64            `json:"firstDay"`
	Daily       []*int           `json:"daily"`
	Scope       string           `json:"scope"`
	Total       int              `json:"total"`
	Favorites   int              `json:"favorites"`
	Folders     []LibraryFolder  `json:"folders"`
	Links       []*AnalyticsLink `json:"links"`
}

type AnalyticsLink struct {
	ID        string            `json:"id"`
	Domain    string            `json:"domain"`
	Slug      string            `json:"slug"`
	Title     string            `json:"title"`
	Folder    string            `json:"folder"`
	State     string            `json:"state"`
	Lifetime  int               `json:"lifetime"`
	Clicks    int               `json:"clicks"`
	Previous  int               `json:"previous"`
	Spark     []int             `json:"spark,omitempty"`
	Splits    []*AnalyticsSplit `json:"splits,omitempty"`
	Breakdown *LifetimeSplit    `json:"breakdown,omitempty"`
}

type LifetimeSplit struct {
	Active  int `json:"active"`
	Retired int `json:"retired"`
}

type AnalyticsSplit struct {
	Revision  int                `json:"revision"`
	StartedAt int64              `json:"startedAt"`
	EndedAt   *int64             `json:"endedAt"`
	Variants  []AnalyticsVariant `json:"variants"`
}

type AnalyticsVariant struct {
	database.SplitWeight
	Clicks int `json:"clicks"`
}

var ErrAnalyticsFilter = errors.New("unknown analytics selection")

const daySeconds = database.DaySeconds

// Readers use one WAL snapshot. They do not acquire the redirect mutex.
func (s *LinkService) Analytics(ctx context.Context, user string, q AnalyticsQuery) (AnalyticsReport, error) {
	var out AnalyticsReport
	if user == "" || (q.Days != 7 && q.Days != 30 && q.Days != 90) {
		return out, ErrAnalyticsFilter
	}
	if q.Scope == "" {
		q.Scope = "all"
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	out.Today = now - now%daySeconds
	out.Scope = q.Scope
	out.Links = []*AnalyticsLink{}
	byID, err := out.selectLinks(ctx, tx, user, q, now)
	if err != nil {
		return out, err
	}
	if q.LinkID != "" {
		if len(out.Links) != 1 {
			return out, ErrLinkNotFound
		}
		if err = out.Links[0].readLifetime(ctx, tx, user); err != nil {
			return out, err
		}
	}
	start := out.Today - int64(q.Days)*daySeconds
	previous := start - int64(q.Days)*daySeconds
	out.Daily = make([]*int, q.Days*2)
	for i := range out.Daily {
		if previous+int64(i)*daySeconds >= out.FirstDay {
			out.Daily[i] = new(int)
		}
	}
	if len(out.Links) == 0 {
		return out, nil
	}

	ids := make([]string, len(out.Links))
	for i, l := range out.Links {
		ids[i] = l.ID
	}
	encoded, err := json.Marshal(ids)
	if err != nil {
		return out, err
	}
	// Bind the selected IDs once per query. Both joins check the owner,
	// including for a single-link report and an empty or foreign folder.
	splits, err := readSplits(ctx, tx, user, string(encoded), byID, max(start, out.FirstDay), out.Today)
	if err != nil {
		return out, err
	}
	err = out.readDays(ctx, tx, user, string(encoded), byID, splits, previous, start)
	return out, err
}

func (out *AnalyticsReport) selectLinks(ctx context.Context, tx *sql.Tx, user string, q AnalyticsQuery, now int64) (map[string]*AnalyticsLink, error) {
	folders, index, err := libraryFolders(ctx, tx, user)
	if err != nil {
		return nil, err
	}
	out.Folders = folders
	if _, ok := index[q.Scope]; !ok && q.Scope != "fav" && q.Scope != "all" {
		return nil, ErrAnalyticsFilter
	}
	rows, err := tx.QueryContext(ctx, `SELECT l.id,l.slug,l.domain,l.title,coalesce(l.folder_id,''),l.is_active,
		coalesce(l.expires_at,0),coalesce(l.max_clicks,0),l.click_count,f.link_id IS NOT NULL,
		l.created_at,coalesce(m.started_at,?)
		FROM links l LEFT JOIN link_measurement m ON m.link_id=l.id
		LEFT JOIN link_favorites f ON f.link_id=l.id AND f.user_id=l.created_by
		WHERE l.created_by=? ORDER BY l.id`, now, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	byID := make(map[string]*AnalyticsLink)
	earliest, unknownUntil := now, int64(0)
	for rows.Next() {
		var l AnalyticsLink
		var active, favorite bool
		var expiry, created, since int64
		var limit int
		if err = rows.Scan(&l.ID, &l.Slug, &l.Domain, &l.Title, &l.Folder, &active, &expiry, &limit, &l.Lifetime, &favorite, &created, &since); err != nil {
			return nil, err
		}
		out.Total++
		if favorite {
			out.Favorites++
		}
		f := &folders[index[l.Folder]]
		f.Count++
		l.Folder = f.ID
		if q.Scope == "fav" && !favorite || q.Scope != "fav" && q.Scope != "all" && q.Scope != l.Folder || q.LinkID != "" && q.LinkID != l.ID {
			continue
		}
		switch {
		case !active:
			l.State = "paused"
		case expiry > 0 && expiry <= now:
			l.State = "expired"
		case limit > 0 && l.Lifetime >= limit:
			l.State = "spent"
		default:
			l.State = "live"
		}
		// A new link contributes zero to the collection before creation.
		// An older unmeasured link instead limits coverage of that selection.
		earliest = min(earliest, since)
		if since > created {
			unknownUntil = max(unknownUntil, since)
		}
		l.Title = cmp.Or(l.Title, l.Slug)
		l.Domain = cmp.Or(l.Domain, q.DefaultDomain)
		byID[l.ID] = &l
		out.Links = append(out.Links, &l)
	}
	since := max(earliest, unknownUntil)
	out.FirstDay = max(out.Today-database.HistoryDays*daySeconds, ((since+daySeconds-1)/daySeconds)*daySeconds)
	return byID, rows.Err()
}

func (l *AnalyticsLink) readLifetime(ctx context.Context, tx *sql.Tx, user string) error {
	var raw string
	v := new(LifetimeSplit)
	if err := tx.QueryRowContext(ctx, `SELECT ab_variants,
		(SELECT coalesce(sum(click_count),0) FROM link_variant_history h WHERE h.link_id=l.id)
		FROM links l WHERE l.id=? AND l.created_by=?`, l.ID, user).Scan(&raw, &v.Retired); err != nil {
		return err
	}
	var active []VariantCount
	if err := json.Unmarshal([]byte(raw), &active); err != nil {
		return err
	}
	for _, a := range active {
		v.Active += a.Clicks
	}
	l.Breakdown = v
	return nil
}

type splitKey struct {
	id       string
	revision int
}

func readSplits(ctx context.Context, tx *sql.Tx, user, ids string, links map[string]*AnalyticsLink, from, today int64) (map[splitKey]*AnalyticsSplit, error) {
	rows, err := tx.QueryContext(ctx, `SELECT s.link_id,s.revision,s.started_at,s.ended_at,s.weights
		FROM json_each(?) ids CROSS JOIN links l ON l.id=ids.value
		CROSS JOIN link_splits s ON s.link_id=l.id
		WHERE l.created_by=? AND (s.ended_at IS NULL OR (s.ended_at>=? AND s.started_at<?))
		ORDER BY s.link_id,s.revision`, ids, user, from, today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	stages := make(map[splitKey]*AnalyticsSplit)
	for rows.Next() {
		var id, raw string
		var split AnalyticsSplit
		if err := rows.Scan(&id, &split.Revision, &split.StartedAt, &split.EndedAt, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(raw), &split.Variants); err != nil {
			return nil, err
		}
		l := links[id]
		l.Splits = append(l.Splits, &split)
		stages[splitKey{id, split.Revision}] = &split
	}
	return stages, rows.Err()
}

// One daily series for the selection, plus at most 17 small trend buckets
// per link. Search, sorting, paging and CSV use exactly the same snapshot.
func (out *AnalyticsReport) readDays(ctx context.Context, tx *sql.Tx, user, ids string, links map[string]*AnalyticsLink, splits map[splitKey]*AnalyticsSplit, previous, start int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT d.link_id,d.day,d.revision,d.variant,d.click_count
		FROM json_each(?) ids CROSS JOIN links l ON l.id=ids.value
		CROSS JOIN link_daily_clicks d ON d.link_id=l.id
		WHERE l.created_by=? AND d.day>=? AND d.day<=?`, ids, user, min(out.Today, max(previous, out.FirstDay)), out.Today)
	if err != nil {
		return err
	}
	defer rows.Close()
	from := max(out.FirstDay, start)
	days := int((out.Today - from) / daySeconds)
	for rows.Next() {
		var id, name string
		var day int64
		var revision, clicks int
		if err := rows.Scan(&id, &day, &revision, &name, &clicks); err != nil {
			return err
		}
		if day == out.Today {
			out.TodayClicks += clicks
			continue
		}
		l := links[id]
		*out.Daily[(day-previous)/daySeconds] += clicks
		if day < start {
			l.Previous += clicks
			continue
		}
		l.Clicks += clicks
		if l.Spark == nil {
			l.Spark = make([]int, min(days, 17))
		}
		i := int((day - from) / daySeconds)
		l.Spark[((i+1)*len(l.Spark)-1)/days] += clicks
		if revision == 0 {
			continue
		}
		split := splits[splitKey{id, revision}]
		if split == nil {
			return errors.New("missing split for measured day")
		}
		found := false
		for i := range split.Variants {
			if split.Variants[i].Name == name {
				split.Variants[i].Clicks += clicks
				found = true
				break
			}
		}
		if !found {
			return errors.New("missing split variant")
		}
	}
	return rows.Err()
}
