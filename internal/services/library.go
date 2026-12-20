package services

import (
	"cmp"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/Ulzuhan/linkup/internal/models"
	"golang.org/x/text/unicode/norm"
)

// Library is the signed-in user's own collection, including for an operator.
// The unpaged API and its administrator permissions remain independent.
type LibraryQuery struct {
	Scope, Search, State, Extra, Sort, DefaultDomain string
	Page, Size                                       int
}

type LibraryFolder struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
	Count int    `json:"count"`
}

type LibraryItem struct {
	models.Link
	Favorite  bool           `json:"favorite"`
	Status    string         `json:"status"`
	Resumable bool           `json:"resumable"`
	Archived  []VariantCount `json:"variant_history,omitempty"`
}

// A sample describes a link, never a visit or a made-up day of traffic.
type ClickSample struct {
	Slug   string `json:"slug"`
	Domain string `json:"domain"`
	Clicks int    `json:"clicks"`
}

type LibraryView struct {
	Revision  string          `json:"revision"`
	Scope     string          `json:"scope"`
	Total     int             `json:"total"`
	Favorites int             `json:"favorites"`
	Folders   []LibraryFolder `json:"folders"`
	Items     []LibraryItem   `json:"items"`
	Counts    map[string]int  `json:"counts"`
	Matching  map[string]int  `json:"matching"`
	Resumable int             `json:"resumable"`
	Clicks    int             `json:"clicks"`
	Chart     []ClickSample   `json:"chart"`
	Found     int             `json:"found"`
	Page      int             `json:"page"`
	Size      int             `json:"size"`
}

// Only the requested page needs routing rules, full addresses and tags.
// Keep selection, counters and rows on the same WAL snapshot, without
// holding the redirect mutex for reads.
func (s *LinkService) Library(ctx context.Context, user string, q LibraryQuery) (LibraryView, error) {
	var v LibraryView
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return v, err
	}
	defer tx.Rollback()
	v, matches, err := libraryMatches(ctx, tx, user, q)
	if err != nil {
		return v, err
	}
	v.Items = []LibraryItem{}
	if len(matches) == 0 {
		return v, nil
	}
	sortLibrary(matches, q.Sort)
	page := matches[(v.Page-1)*v.Size : min(v.Page*v.Size, v.Found)]
	ids := make([]string, len(page))
	for i, m := range page {
		ids[i] = m.id
	}
	data, _ := json.Marshal(ids)
	// Let the small list of requested IDs drive indexed primary-key lookups.
	// Otherwise SQLite may rescan json_each once per link in the account.
	rows, err := tx.QueryContext(ctx, `SELECT l.id,slug,domain,target_url,'',title,folder_id,tags,
		CASE WHEN pin_hash <> '' THEN 'set' ELSE '' END,redirect_type,expires_at,max_clicks,
		click_count,last_clicked_at,created_by,is_active,ios_url,android_url,locale_routing,
		ab_variants,created_at,updated_at
		FROM json_each(?) p CROSS JOIN links l ON l.id=p.value
		WHERE l.created_by=? ORDER BY p.key`, string(data), user)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	links, err := scanLinks(rows)
	if err != nil {
		return v, err
	}
	if err := rows.Err(); err != nil {
		return v, err
	}
	if len(links) != len(page) {
		return v, errors.New("incomplete link page")
	}
	history, err := archivedCounts(ctx, tx, user, string(data))
	if err != nil {
		return v, err
	}
	for i, l := range links {
		m := page[i]
		if l.ID != m.id {
			return v, errors.New("link order mismatch")
		}
		l.PinHash = ""
		v.Items = append(v.Items, LibraryItem{Link: l, Favorite: m.favorite, Status: m.status, Resumable: m.resumable, Archived: history[l.ID]})
	}
	return v, nil
}

type libraryRow struct {
	id, domain, slug, folder, status, title string
	favorite, resumable                     bool
	clicks                                  int
	created, last, expiry                   int64
}

func sortLibrary(matches []libraryRow, order string) {
	slices.SortStableFunc(matches, func(a, b libraryRow) int {
		var c int
		switch order {
		case "old":
			c = cmp.Compare(a.created, b.created)
		case "most":
			c = cmp.Compare(b.clicks, a.clicks)
		case "least":
			c = cmp.Compare(a.clicks, b.clicks)
		case "last":
			c = cmp.Compare(b.last, a.last)
		case "az":
			c = cmp.Compare(a.title, b.title)
		case "expiry":
			switch {
			case a.expiry <= 0 && b.expiry > 0:
				return 1
			case b.expiry <= 0 && a.expiry > 0:
				return -1
			default:
				c = cmp.Compare(a.expiry, b.expiry)
			}
		}
		return cmp.Or(c, cmp.Compare(b.created, a.created))
	})
}

func foldLibrary(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return unicode.ToLower(r)
	}, norm.NFD.String(strings.ReplaceAll(strings.ReplaceAll(value, "ß", "ss"), "ẞ", "ss")))
}

func libraryFolders(ctx context.Context, tx *sql.Tx, user string) ([]LibraryFolder, map[string]int, error) {
	folders := []LibraryFolder{{ID: "0"}}
	index := map[string]int{"0": 0}
	rows, err := tx.QueryContext(ctx, `SELECT id,name,color FROM folders WHERE created_by=? ORDER BY name,id`, user)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var f LibraryFolder
		if err := rows.Scan(&f.ID, &f.Name, &f.Color); err != nil {
			return nil, nil, err
		}
		index[f.ID] = len(folders)
		folders = append(folders, f)
	}
	return folders, index, rows.Err()
}

func libraryCounts() map[string]int {
	return map[string]int{"active": 0, "paused": 0, "expired": 0, "spent": 0}
}

func libraryMatches(ctx context.Context, tx *sql.Tx, user string, q LibraryQuery) (LibraryView, []libraryRow, error) {
	v := LibraryView{Scope: q.Scope, Size: q.Size, Counts: libraryCounts(), Matching: libraryCounts(), Chart: []ClickSample{}}
	if v.Size != 50 && v.Size != 100 {
		v.Size = 25
	}
	folders, index, err := libraryFolders(ctx, tx, user)
	if err != nil {
		return v, nil, err
	}
	v.Folders = folders
	if _, ok := index[v.Scope]; !ok && v.Scope != "fav" {
		v.Scope = "all"
	}
	now := time.Now().Unix()
	terms := strings.Fields(foldLibrary(q.Search))
	// Only fetch the text columns needed by this filter. The stable order
	// makes the revision independent of pagination and display sorting.
	text := `,'','',''`
	if len(terms) > 0 {
		text = `,l.title,l.target_url,l.tags`
	} else if q.Sort == "az" {
		text = `,l.title,'',''`
	}
	rows, err := tx.QueryContext(ctx, `SELECT l.id,l.domain,l.slug,coalesce(l.folder_id,''),
		l.is_active,l.created_at,coalesce(l.expires_at,0),coalesce(l.max_clicks,0),
		l.click_count,coalesce(l.last_clicked_at,0),l.pin_hash<>'',f.link_id IS NOT NULL`+text+`
		FROM links l LEFT JOIN link_favorites f ON f.link_id=l.id AND f.user_id=l.created_by
		WHERE l.created_by=? ORDER BY l.created_at DESC,l.rowid DESC`, user)
	if err != nil {
		return v, nil, err
	}
	defer rows.Close()
	var matches []libraryRow
	revision := sha256.New()
next:
	for rows.Next() {
		var m libraryRow
		var active, pin bool
		var cap int
		var title, dest, tags string
		if err := rows.Scan(&m.id, &m.domain, &m.slug, &m.folder, &active, &m.created, &m.expiry, &cap, &m.clicks, &m.last, &pin, &m.favorite, &title, &dest, &tags); err != nil {
			return v, nil, err
		}
		v.Total++
		if m.favorite {
			v.Favorites++
		}
		f := &v.Folders[index[m.folder]]
		f.Count++
		if v.Scope == "fav" && !m.favorite || v.Scope != "all" && v.Scope != "fav" && v.Scope != f.ID {
			continue
		}
		expired := m.expiry > 0 && m.expiry <= now
		spent := cap > 0 && m.clicks >= cap
		switch {
		case !active:
			m.status = "paused"
			m.resumable = !expired && !spent
		case expired:
			m.status = "expired"
		case spent:
			m.status = "spent"
		default:
			m.status = "active"
		}
		switch q.Extra {
		case "pin":
			if !pin {
				continue
			}
		case "zero":
			if m.clicks != 0 {
				continue
			}
		case "soon":
			if m.status != "active" || m.expiry <= 0 || m.expiry > now+7*86400 {
				continue
			}
		case "cap":
			if cap <= 0 {
				continue
			}
		case "never":
			if m.expiry > 0 {
				continue
			}
		}
		if len(terms) > 0 {
			var labels []string
			_ = json.Unmarshal([]byte(tags), &labels)
			search := foldLibrary(title + " " + cmp.Or(m.domain, q.DefaultDomain) + "/" + m.slug + " " + dest + " " + f.Name)
			if len(labels) > 0 {
				search += " #" + foldLibrary(strings.Join(labels, " #"))
			}
			for _, term := range terms {
				if !strings.Contains(search, term) {
					continue next
				}
			}
		}
		v.Counts[m.status]++
		if q.State != "" && m.status != q.State {
			continue
		}
		if q.Sort == "az" {
			m.title = foldLibrary(cmp.Or(title, m.slug))
		}
		v.Matching[m.status]++
		if m.resumable {
			v.Resumable++
		}
		v.Clicks += m.clicks
		if len(v.Chart) < 14 {
			v.Chart = append(v.Chart, ClickSample{m.slug, m.domain, m.clicks})
		}
		// A fresh ordinary click must not invalidate a pending move. Recheck
		// set membership and eligibility, including the final budgeted click.
		fmt.Fprintf(revision, "%q %q %s %t %t\n", m.id, m.folder, m.status, m.resumable, m.favorite)
		matches = append(matches, m)
	}
	if err := rows.Err(); err != nil {
		return v, nil, err
	}
	v.Revision = hex.EncodeToString(revision.Sum(nil))
	v.Found = len(matches)
	v.Page = min(max(q.Page, 1), max(1, (v.Found+v.Size-1)/v.Size))
	return v, matches, nil
}
