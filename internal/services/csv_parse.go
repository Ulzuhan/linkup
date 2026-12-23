package services

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Ulzuhan/linkup/internal/models"
	"golang.org/x/text/unicode/norm"
)

const (
	MaxCSVBytes  = 10 << 20
	maxCSVRows   = 10000
	maxCSVFields = 64
	// bcrypt is intentionally expensive. Reject oversized PIN batches before
	// doing the work and keep it outside the redirect critical section.
	maxCSVProtected = 50
)

var (
	ErrCSVFormat    = errors.New("invalid_csv")
	ErrCSVSize      = errors.New("file_too_large")
	ErrCSVRows      = errors.New("too_many_rows")
	ErrCSVMapping   = errors.New("invalid_columns")
	ErrCSVFolder    = errors.New("invalid_folder")
	ErrCSVChanged   = errors.New("review_changed")
	ErrCSVBusy      = errors.New("import_busy")
	ErrCSVPINs      = errors.New("too_many_pins")
	ErrCSVSelection = errors.New("empty_selection")
)

type CSVOptions struct {
	// Zero-based indexes. A negative value opts out of an optional field.
	Columns     map[string]int `json:"columns,omitempty"`
	Aliases     map[int]string `json:"aliases,omitempty"`
	Folder      string         `json:"folder,omitempty"`
	KeepRepeats bool           `json:"keep_repeats,omitempty"`
}

type CSVReview struct {
	Token     string         `json:"token,omitempty"`
	Headers   []string       `json:"headers"`
	Columns   map[string]int `json:"columns"`
	Fixed     []string       `json:"fixed,omitempty"`
	Separator string         `json:"separator"`
	Rows      []CSVRow       `json:"rows"`
	Ready     int            `json:"ready"`
	Count     int            `json:"count"`
}

type CSVRow struct {
	Number    int    `json:"number"`
	Slug      string `json:"slug"`
	URL       string `json:"url"`
	Title     string `json:"title"`
	Removed   int    `json:"removed,omitempty"`
	Protected bool   `json:"protected,omitempty"`
	Paused    bool   `json:"paused,omitempty"`
	Remaining *int   `json:"remaining,omitempty"`
	Expires   *int64 `json:"expires,omitempty"`
	Routes    bool   `json:"routes,omitempty"`
	Category  string `json:"category"`
	Reason    string `json:"reason,omitempty"`
}

// Only a CSVRow can leave the service. In particular, don't serialize the
// uploaded PIN or the text of a rejected URL in a review or an error report.
type csvEntry struct {
	row            CSVRow
	link           models.Link
	pin            string
	keepEmptyTitle bool // An explicit title in a new export can be intentionally blank.
}

type csvDraft struct {
	review  CSVReview
	entries []csvEntry
}

var csvNames = map[string][]string{
	"target_url": {"url", "target", "destination", "destination url", "long url", "link", "url larga", "enlace", "url de destino", "destino", "adresse", "url cible", "cible", "url de destination", "ziel", "ziel url", "lang url"},
	"slug":       {"custom_slug", "alias", "ruta", "short code", "kurzname", "kurzel"},
	"title":      {"titulo", "titre", "titel", "name", "nombre", "nom"},
	"pin":        {"codigo pin", "code pin", "passcode", "pin code"},
	"max_clicks": {"click limit", "max clics", "limite de clics", "clics maximos", "clics maximum", "klicklimit", "max klicks"},
	"expires_at": {"expires", "expiration", "expiry", "caducidad", "caduca", "expira", "expiration date", "date d expiration", "ablauf", "ablaufdatum"},
	"has_pin":    {"protected", "protegido", "protege", "geschutzt"},
	"status":     {"state", "estado", "statut", "etat"},
	"clicks":     {"click_count", "clics", "klicks"},
	"domain":     {}, "redirect_type": {}, "ios_url": {}, "android_url": {},
	"locale_routing": {}, "ab_variants": {}, "tags": {}, "linkup_title_encoding": {},
}

func csvName(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, norm.NFD.String(name))
}

var columnNames = func() map[string]string {
	out := map[string]string{}
	for field, names := range csvNames {
		out[csvName(field)] = field
		for _, name := range names {
			out[csvName(name)] = field
		}
	}
	return out
}()

func columnsFor(headers []string, overrides map[string]int) (map[string]int, error) {
	if len(headers) == 0 || len(headers) > maxCSVFields {
		return nil, ErrCSVMapping
	}
	columns := map[string]int{}
	for i, name := range headers {
		if len(name) > 160 {
			return nil, ErrCSVMapping
		}
		field := columnNames[csvName(name)]
		if field == "" {
			continue
		}
		if _, dup := columns[field]; dup {
			// Prefer the explicit destination to a generic "link" field.
			if field == "target_url" {
				if columns[field] >= 0 && csvName(headers[columns[field]]) == "targeturl" {
					continue
				}
				if csvName(name) == "targeturl" {
					columns[field] = i
					continue
				}
				if _, manual := overrides[field]; manual {
					continue
				}
				columns[field] = -1
				continue
			}
			return nil, ErrCSVMapping
		}
		columns[field] = i
	}
	for field, i := range overrides {
		switch field {
		case "target_url", "slug", "title", "max_clicks", "pin", "expires_at":
		default:
			return nil, ErrCSVMapping
		}
		if i < -1 || i >= len(headers) {
			return nil, ErrCSVMapping
		}
		// Recognised restrictions cannot silently disappear during remapping.
		if idx, found := columns[field]; found && (field == "pin" || field == "max_clicks" || field == "expires_at") && i != idx {
			return nil, ErrCSVMapping
		}
		if original, found := columns["title"]; field == "title" && (!found || original != i) {
			// An explicitly remapped title comes from a different cell.
			delete(columns, "linkup_title_encoding")
		}
		if i < 0 {
			delete(columns, field)
		} else {
			columns[field] = i
		}
	}
	if _, ok := columns["title"]; !ok {
		delete(columns, "linkup_title_encoding")
	}
	used := map[int]bool{}
	for k, i := range columns {
		if i < 0 {
			delete(columns, k)
			continue
		}
		if used[i] {
			return nil, ErrCSVMapping
		}
		used[i] = true
	}
	return columns, nil
}

func csvReader(data []byte, sep rune) *csv.Reader {
	reader := csv.NewReader(bytes.NewReader(data))
	reader.Comma = sep
	// A tab is whitespace to encoding/csv. Trimming it would merge
	// adjacent separators and move values into the wrong column.
	reader.TrimLeadingSpace = sep != '\t'
	reader.FieldsPerRecord = -1
	return reader
}

// The CSV decoder allocates an index and position for every field before
// returning a record. Bound its work even for a dense file of separators.
// Doubled quotes toggle twice. The decoder still validates CSV syntax.
func checkCSVWidth(data []byte, sep byte) error {
	quoted, fields := false, 1
	for _, b := range data {
		switch {
		case b == '"':
			quoted = !quoted
		case !quoted && b == '\n':
			fields = 1
		case !quoted && b == sep:
			fields++
			if fields > maxCSVFields {
				return ErrCSVMapping
			}
		}
	}
	return nil
}

func readCSV(data []byte, opts CSVOptions, host string) (*csvDraft, error) {
	if len(data) > MaxCSVBytes {
		return nil, ErrCSVSize
	}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return nil, ErrCSVFormat
	}
	var reader *csv.Reader
	var headers []string
	for _, sep := range []rune{',', ';', '\t'} {
		// Limit delimiter probing too. Even a fully quoted header of
		// 64 escaped 160-byte labels fits in this prefix.
		candidate := csvReader(data[:min(len(data), 32<<10)], sep)
		h, err := candidate.Read()
		if err == nil && len(h) > len(headers) {
			headers = h
			reader = candidate
		}
	}
	if reader == nil {
		return nil, ErrCSVFormat
	}
	if err := checkCSVWidth(data, byte(reader.Comma)); err != nil {
		return nil, err
	}
	reader = csvReader(data, reader.Comma)
	headers, err := reader.Read()
	if err != nil {
		return nil, ErrCSVFormat
	}
	columns, err := columnsFor(headers, opts.Columns)
	if err != nil {
		return nil, err
	}
	d := &csvDraft{review: CSVReview{Headers: headers, Columns: columns, Separator: string(reader.Comma), Rows: []CSVRow{}}}
	for _, field := range []string{"pin", "max_clicks", "expires_at"} {
		if index, ok := columns[field]; ok && columnNames[csvName(headers[index])] == field {
			d.review.Fixed = append(d.review.Fixed, field)
		}
	}
	_, mapped := columns["target_url"]
	for {
		record, err := reader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, ErrCSVFormat
		}
		d.review.Count++
		if d.review.Count > maxCSVRows {
			return nil, ErrCSVRows
		}
		if !mapped {
			continue
		}
		get := func(field string) string {
			if i, ok := columns[field]; ok && i < len(record) {
				return strings.TrimSpace(record[i])
			}
			return ""
		}
		// Record ordinals, not byte positions, stay stable with multiline titles.
		n := d.review.Count + 1
		slug := get("slug")
		if alias, ok := opts.Aliases[n]; ok {
			slug = strings.TrimSpace(alias)
		}
		if len(slug) > 1 && strings.HasPrefix(slug, "'-") {
			slug = slug[1:]
		}
		entry := csvEntry{row: CSVRow{Number: n, Slug: slug, Category: "error"}}
		if len(record) != len(headers) {
			entry.row.Reason = "width"
		} else {
			entry.row.Reason = entry.parse(get, host, opts.Folder)
		}
		d.entries = append(d.entries, entry)
	}
	if d.review.Count == 0 {
		return nil, ErrCSVFormat
	}
	return d, nil
}

func csvTarget(raw, host string) (string, int, bool) {
	if len(raw) > 8192 || strings.ContainsAny(raw, "\r\n\t") {
		return "", 0, false
	}
	clean, removed, err := CleanURL(raw, host)
	if err != nil {
		return "", 0, false
	}
	u, err := url.Parse(clean)
	if err != nil || u.User != nil || u.Hostname() == "" {
		return "", 0, false
	}
	hostname := strings.TrimSuffix(u.Hostname(), ".")
	if net.ParseIP(hostname) == nil && (!strings.Contains(hostname, ".") || strings.Contains(hostname, "..") || strings.HasPrefix(hostname, ".")) {
		return "", 0, false
	}
	return clean, len(removed), true
}

func csvTitle(value, encoding string) (string, bool) {
	switch encoding {
	case "text":
		// Preserve literal apostrophes, including ones before operators.
	case "apostrophe":
		if !strings.HasPrefix(value, "'") || !csvFormula(value[1:]) {
			return "", false
		}
		value = value[1:]
	case "json":
		// Each original byte can expand to at most six characters.
		if len(value) > 6*1024+2 || !strings.HasPrefix(value, `"`) || json.Unmarshal([]byte(value), &value) != nil {
			return "", false
		}
		value = strings.TrimSpace(value)
	case "":
		// Legacy files have no flag and used one prefix for formulas.
		if strings.HasPrefix(value, "'") && csvFormula(value[1:]) {
			value = value[1:]
		}
	default:
		return "", false
	}
	if len(value) > 1024 || strings.IndexByte(value, 0) >= 0 {
		return "", false
	}
	return value, true
}

func (e *csvEntry) parse(get func(string) string, host, folder string) string {
	row, l := &e.row, &e.link
	if get("domain") != "" {
		return "domain"
	}
	e.pin = get("pin")
	if len(e.pin) > 72 {
		return "pinLength"
	}
	switch strings.ToLower(get("has_pin")) {
	case "true", "1", "yes", "sí", "si", "oui", "ja":
		if e.pin == "" {
			return "pinMissing"
		}
	case "", "false", "0", "no", "non", "nein":
	default:
		return "pinMissing"
	}
	row.Protected = e.pin != ""
	l.HasPIN = row.Protected
	if get("target_url") == "" {
		return "missing"
	}
	clean, count, ok := csvTarget(get("target_url"), host)
	if !ok {
		return "destination"
	}
	row.URL, row.Removed = clean, count
	l.TargetURL, l.OriginalURL = clean, clean
	l.Slug = row.Slug
	if folder != "" {
		l.FolderID = &folder
	}
	encoding := get("linkup_title_encoding")
	row.Title, ok = csvTitle(get("title"), encoding)
	if !ok {
		return "title"
	}
	e.keepEmptyTitle = encoding == "text" && row.Title == ""
	l.Title = row.Title
	l.IsActive = true
	switch strings.ToLower(get("status")) {
	case "", "active", "activo", "actif", "aktiv":
	case "paused", "inactive", "pausado", "inactivo", "en pause", "pausiert":
		row.Paused = true
		l.IsActive = false
	case "expired", "spent", "exhausted", "caducado", "agotado", "expiré", "abgelaufen":
		return "ended"
	default:
		return "status"
	}
	l.RedirectType = 302
	switch get("redirect_type") {
	case "", "302":
	case "301":
		l.RedirectType = 301
	default:
		return "redirect"
	}
	if date := get("expires_at"); date != "" {
		stamp, err := strconv.ParseInt(date, 10, 64)
		if err != nil {
			t, err := time.Parse(time.RFC3339, date)
			if err != nil {
				return "expiry"
			}
			stamp = t.Unix()
		}
		if stamp <= 0 || stamp > 253402300799 {
			return "expiry"
		}
		if stamp <= time.Now().Unix() {
			return "ended"
		}
		row.Expires = &stamp
		l.ExpiresAt = &stamp
	}
	if cap := get("max_clicks"); cap != "" {
		limit, err := strconv.Atoi(cap)
		if err != nil || limit < 1 || int64(limit) > 1<<53-1 {
			return "limit"
		}
		// An older export contains the original cap and used clicks. Only
		// carry forward the remaining allowance; never manufacture history.
		if used := get("clicks"); used != "" {
			n, err := strconv.Atoi(used)
			if err != nil || n < 0 {
				return "limit"
			}
			if n >= limit {
				return "ended"
			}
			limit -= n
		}
		row.Remaining = &limit
		l.MaxClicks = &limit
	}
	if tags := get("tags"); tags != "" && (len(tags) > 8192 || json.Unmarshal([]byte(tags), &l.Tags) != nil) {
		return "tags"
	}
	if s := get("locale_routing"); s != "" && json.Unmarshal([]byte(s), &l.LocaleRouting) != nil {
		return "rules"
	}
	if s := get("ab_variants"); s != "" && json.Unmarshal([]byte(s), &l.ABVariants) != nil {
		return "rules"
	}
	if len(l.LocaleRouting) > 128 || len(l.ABVariants) > 128 {
		return "rules"
	}
	check := func(raw string) (string, bool) {
		c, n, valid := csvTarget(raw, host)
		row.Removed += n
		row.Routes = true
		return c, valid
	}
	if s := get("ios_url"); s != "" {
		if l.IOSURL, ok = check(s); !ok {
			return "rules"
		}
	}
	if s := get("android_url"); s != "" {
		if l.AndroidURL, ok = check(s); !ok {
			return "rules"
		}
	}
	for k, v := range l.LocaleRouting {
		if !editorLanguage.MatchString(k) {
			return "rules"
		}
		if l.LocaleRouting[k], ok = check(v); !ok {
			return "rules"
		}
	}
	names := map[string]bool{}
	var total int64
	for i := range l.ABVariants {
		v := &l.ABVariants[i]
		v.Name = strings.TrimSpace(v.Name)
		if v.Name == "" || names[v.Name] || v.Weight < 1 || int64(v.Weight) > 1<<53-1-total {
			return "rules"
		}
		total += int64(v.Weight)
		names[v.Name] = true
		v.ClickCount = 0
		if v.TargetURL, ok = check(v.TargetURL); !ok {
			return "rules"
		}
	}
	return ""
}
