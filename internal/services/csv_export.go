package services

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Ulzuhan/linkup/internal/models"
)

func csvFormula(value string) bool {
	s := strings.TrimLeftFunc(value, func(r rune) bool { return unicode.IsSpace(r) || r == '\ufeff' })
	first, _ := utf8.DecodeRuneInString(s)
	return strings.ContainsRune("=+-@＝＋－＠", first) || len(value) > 0 && strings.ContainsAny(value[:1], "\r\n\t")
}

func csvSafe(value string) string {
	if csvFormula(value) {
		return "'" + value
	}
	return value
}

func (s *CSVService) ExportCSV(w io.Writer, user string, all bool) error {
	return s.ExportContext(context.Background(), w, user, all, "", "")
}

func csvTime(n int64) string {
	if n <= 0 {
		return ""
	}
	return time.Unix(n, 0).UTC().Format(time.RFC3339)
}

// Stream from a single consistent SQLite snapshot. Portable files carry
// configuration, statistics carry no targets and neither contains a PIN.
// Older API clients still see the original first eleven columns.
func (s *CSVService) ExportContext(ctx context.Context, w io.Writer, user string, all bool, format, folder string) error {
	return s.exportCSV(ctx, w, user, all, format, folder, false)
}

// ExportOwnerMigration includes private routes only for a single owner's explicit migration.
// The ordinary, administrative and statistics exports cannot opt in.
func (s *CSVService) ExportOwnerMigration(ctx context.Context, w io.Writer, user, folder string) error {
	return s.exportCSV(ctx, w, user, false, "portable", folder, true)
}

func (s *CSVService) exportCSV(ctx context.Context, w io.Writer, user string, all bool, format, folder string, includeProtected bool) error {
	var header []string
	extra := []string{"Expires At", "Redirect Type", "iOS URL", "Android URL", "Locale Routing", "AB Variants", "Tags", "linkup_title_encoding"}
	switch format {
	case "stats":
		header = []string{"Slug", "Status", "Clicks", "Max Clicks", "Created At", "Last Clicked At", "Expires At"}
	case "portable":
		header = append([]string{"slug", "target_url", "title", "max_clicks", "has_pin", "status"}, extra...)
	case "":
		header = append([]string{"ID", "Slug", "Domain", "Target URL", "Original URL", "Title", "Clicks", "Max Clicks", "Has PIN", "Status", "Created At"}, extra...)
	default:
		return ErrCSVFormat
	}
	query := `SELECT id,slug,domain,target_url,original_url,title,click_count,ifnull(max_clicks,0),pin_hash<>'',is_active,
		created_at,ifnull(last_clicked_at,0),ifnull(expires_at,0),redirect_type,ios_url,android_url,locale_routing,ab_variants,tags FROM links WHERE 1=1`
	var args []any
	if !all || format != "" || folder != "" {
		query += " AND created_by=?"
		args = append(args, user)
	}
	if folder != "" {
		query += " AND folder_id=?"
		args = append(args, folder)
	}
	if format == "portable" {
		query += " AND domain=''"
	}
	rows, err := s.linkService.db.QueryContext(ctx, query+" ORDER BY created_at DESC, rowid ASC", args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	writer := csv.NewWriter(w)
	if err := writer.Write(header); err != nil {
		return err
	}
	now := time.Now().Unix()
	for rows.Next() {
		var id, slug, domain, target, original, title, ios, android, locales, variants, tags string
		var active, pin bool
		var clicks, cap, redirect int
		var created, last, expires int64
		if err := rows.Scan(&id, &slug, &domain, &target, &original, &title, &clicks, &cap, &pin, &active, &created, &last, &expires, &redirect, &ios, &android, &locales, &variants, &tags); err != nil {
			return err
		}
		status := "active"
		switch {
		case !active:
			status = "paused"
		case expires > 0 && expires <= now:
			status = "expired"
		case cap > 0 && clicks >= cap:
			status = "spent"
		}
		limit := ""
		if cap > 0 {
			if format == "portable" {
				cap = max(0, cap-clicks)
				if cap == 0 {
					status = "spent"
				}
			}
			limit = strconv.Itoa(cap)
		}
		if pin && !includeProtected {
			// Free text can also contain the private URL. Keep the row, its
			// protection marker and limits, never substitute a usable target.
			target, original, title, ios, android, locales, variants, tags = "", "", "", "", "", "", "", ""
		}
		encoding := "text"
		if format != "stats" {
			switch {
			case strings.Contains(title, "\r"):
				// CSV readers normalize CRLF, even inside a quoted field.
				data, err := json.Marshal(title)
				if err != nil {
					return err
				}
				title, encoding = string(data), "json"
			case csvFormula(title):
				// csvSafe below adds one apostrophe. A literal one is data.
				encoding = "apostrophe"
			}
		}
		var row []string
		switch format {
		case "stats":
			row = []string{slug, status, strconv.Itoa(clicks), limit, csvTime(created), csvTime(last), csvTime(expires)}
		case "portable":
			row = []string{slug, target, title, limit, strconv.FormatBool(pin), status}
		default:
			row = []string{id, slug, domain, target, original, title, strconv.Itoa(clicks), limit, strconv.FormatBool(pin), status, csvTime(created)}
		}
		if format != "stats" {
			// Counts belong to the source, even when a name is reused.
			if variants != "" && variants != "null" && variants != "[]" {
				var rules []models.ABVariant
				if err := json.Unmarshal([]byte(variants), &rules); err != nil {
					return err
				}
				for i := range rules {
					rules[i].ClickCount = 0
				}
				data, _ := json.Marshal(rules)
				variants = string(data)
			}
			for _, v := range []*string{&locales, &variants, &tags} {
				if *v == "null" || *v == "[]" || *v == "{}" {
					*v = ""
				}
			}
			row = append(row, csvTime(expires), strconv.Itoa(redirect), ios, android, locales, variants, tags, encoding)
		}
		for i, v := range row {
			row[i] = csvSafe(v)
		}
		if err := writer.Write(row); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	writer.Flush()
	return writer.Error()
}
