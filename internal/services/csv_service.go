package services

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/google/uuid"
)

type BulkImportResult struct {
	TotalProcessed int      `json:"total_processed"`
	TotalCreated   int      `json:"total_created"`
	TotalSkipped   int      `json:"total_skipped"`
	Errors         []string `json:"errors"`
	UndoUntil      int64    `json:"undo_until,omitempty"`
	Undone         bool     `json:"undone,omitempty"`
	Removed        int      `json:"removed,omitempty"`
	Kept           int      `json:"kept,omitempty"`
}

type CSVService struct {
	linkService *LinkService
	mu          sync.Mutex
	receipts    map[string]*csvReceipt
	busy        map[string]bool
	heldRows    int // Memory budget for unexpired import results and undo stamps.
}

func NewCSVService(linkService *LinkService) *CSVService {
	return &CSVService{linkService: linkService, receipts: map[string]*csvReceipt{}, busy: map[string]bool{}}
}

// No uploaded files, targets or PINs are retained between requests. A retry
// must present the same file, options and selection. A restart invalidates
// the token rather than accepting a second batch with fresh random slugs.
type csvReceipt struct {
	user                     string
	expires                  time.Time
	input, review, selection [32]byte
	result                   *BulkImportResult
	inserted                 map[string][32]byte
	reserved                 int
}

func csvDigest(v any) [32]byte {
	b, _ := json.Marshal(v)
	return sha256.Sum256(b)
}
func inputHash(data []byte, opts CSVOptions) [32]byte {
	return csvDigest([][32]byte{sha256.Sum256(data), csvDigest(opts)})
}

type csvIndex struct {
	aliases, targets, blocked map[string]bool
}

func csvSet(ctx context.Context, tx *sql.Tx, query string, args ...any) (map[string]bool, error) {
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			return nil, err
		}
		out[value] = true
	}
	return out, rows.Err()
}

// Destination matching is strictly personal. Only aliases (public and
// unique) are checked across owners, without returning anybody else's URL.
func (d *csvDraft) index(ctx context.Context, tx *sql.Tx, user string, opts CSVOptions) (csvIndex, error) {
	folder := opts.Folder
	var idx csvIndex
	if folder != "" {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM folders WHERE id=? AND created_by=?`, folder, user).Scan(&n); err != nil {
			return idx, err
		}
		if n == 0 {
			return idx, ErrCSVFolder
		}
	}
	slugs := make([]string, 0, len(d.entries))
	for _, e := range d.entries {
		if e.row.Slug != "" {
			slugs = append(slugs, e.row.Slug)
		}
	}
	b, _ := json.Marshal(slugs)
	var err error
	idx.aliases, err = csvSet(ctx, tx, `SELECT l.slug FROM json_each(?) a CROSS JOIN links l ON l.slug=a.value AND l.domain=''`, string(b))
	if err != nil {
		return idx, err
	}
	if !opts.KeepRepeats {
		// Don't materialize the whole library for a small transfer.
		urls := make([]string, 0, len(d.entries))
		for _, e := range d.entries {
			if e.row.URL != "" {
				urls = append(urls, e.row.URL)
			}
		}
		requested, _ := json.Marshal(urls)
		idx.targets, err = csvSet(ctx, tx, `SELECT target_url FROM links WHERE created_by=? AND target_url IN (SELECT value FROM json_each(?))`, user, string(requested))
		if err != nil {
			return idx, err
		}
	}
	idx.blocked, err = csvSet(ctx, tx, `SELECT domain FROM blocked_domains`)
	return idx, err
}

func (idx csvIndex) forbidden(l *models.Link) bool {
	if len(idx.blocked) == 0 {
		return false
	}
	check := func(raw string) bool {
		if raw == "" {
			return false
		}
		u, err := url.Parse(raw)
		return err != nil || idx.blocked[strings.ToLower(u.Hostname())]
	}
	if check(l.TargetURL) || check(l.IOSURL) || check(l.AndroidURL) {
		return true
	}
	for _, dest := range l.LocaleRouting {
		if check(dest) {
			return true
		}
	}
	for _, v := range l.ABVariants {
		if check(v.TargetURL) {
			return true
		}
	}
	return false
}

func (s *CSVService) review(ctx context.Context, data []byte, user string, opts CSVOptions) (*csvDraft, error) {
	d, err := readCSV(data, opts, s.linkService.ownHost)
	if err != nil || len(d.entries) == 0 {
		return d, err
	}
	tx, err := s.linkService.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	idx, err := d.index(ctx, tx, user, opts)
	if err != nil {
		return nil, err
	}
	aliases, targets := map[string]bool{}, map[string]bool{}
	for i := range d.entries {
		e := &d.entries[i]
		r := &e.row
		switch {
		case r.Reason != "":
		case idx.forbidden(&e.link):
			r.Reason = "destination"
		case r.Slug != "" && s.linkService.ValidateCustomSlug(r.Slug) != nil:
			r.Reason = "alias"
		case idx.aliases[r.Slug]:
			r.Category, r.Reason = "conflict", "taken"
		case aliases[r.Slug]:
			r.Category, r.Reason = "conflict", "repeatedAlias"
		case !opts.KeepRepeats && idx.targets[r.URL]:
			r.Category, r.Reason = "duplicate", "inLibrary"
		case !opts.KeepRepeats && targets[r.URL]:
			r.Category, r.Reason = "duplicate", "inFile"
		default:
			r.Category = "ready"
			if r.Slug != "" {
				aliases[r.Slug] = true
			}
			targets[r.URL] = true
			d.review.Ready++
		}
		d.review.Rows = append(d.review.Rows, *r)
	}
	return d, nil
}

func (s *CSVService) PreviewCSV(ctx context.Context, data []byte, user string, opts CSVOptions) (CSVReview, error) {
	d, err := s.review(ctx, data, user, opts)
	if err != nil {
		return CSVReview{}, err
	}
	if d.review.Ready == 0 {
		return d.review, nil
	}
	now := time.Now()
	rc := &csvReceipt{user: user, expires: now.Add(15 * time.Minute), input: inputHash(data, opts), review: csvDigest(d.review)}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(now)
	// Keep multiple tabs independent and cap even abandoned reviews.
	var oldest string
	pending := 0
	for key, prev := range s.receipts {
		if s.busy[prev.user] {
			continue
		}
		if prev.user == user && prev.result == nil {
			pending++
			if oldest == "" || prev.expires.Before(s.receipts[oldest].expires) {
				oldest = key
			}
		}
	}
	if pending >= 12 {
		delete(s.receipts, oldest)
	}
	if len(s.receipts) >= 512 {
		return CSVReview{}, ErrCSVBusy
	}
	d.review.Token = uuid.NewString()
	s.receipts[d.review.Token] = rc
	return d.review, nil
}

// Receipts contain only digests, IDs and counts or reason codes. Bound the
// cost of committed receipts too, including batches with many skipped rows.
// Never evict another owner's active undo window to fit a new import.
func (s *CSVService) pruneLocked(now time.Time) {
	for key, rc := range s.receipts {
		if s.busy[rc.user] {
			continue
		}
		if !now.Before(rc.expires) {
			s.heldRows -= rc.reserved
			delete(s.receipts, key)
		} else if rc.result != nil && rc.inserted != nil && now.Unix() >= rc.result.UndoUntil {
			s.heldRows -= len(rc.inserted)
			rc.reserved -= len(rc.inserted)
			rc.inserted = nil
		}
	}
}

func (s *CSVService) reserve(rc *csvReceipt, rows int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pruneLocked(time.Now())
	if s.heldRows-rc.reserved+rows > 10*maxCSVRows {
		return false
	}
	s.heldRows += rows - rc.reserved
	rc.reserved = rows
	return true
}

func (s *CSVService) claim(user, token string) (*csvReceipt, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy[user] || len(s.busy) >= 2 {
		return nil, ErrCSVBusy
	}
	receipt := s.receipts[token]
	if token != "" && (receipt == nil || receipt.user != user || !time.Now().Before(receipt.expires)) {
		return nil, ErrCSVChanged
	}
	s.busy[user] = true
	return receipt, nil
}

func (s *CSVService) release(user string) {
	s.mu.Lock()
	delete(s.busy, user)
	s.mu.Unlock()
}

func (s *CSVService) ConfirmCSV(ctx context.Context, data []byte, user string, opts CSVOptions, token string, skip []int) (BulkImportResult, error) {
	var result BulkImportResult
	if token == "" {
		return result, ErrCSVChanged
	}
	rc, err := s.claim(user, token)
	if err != nil {
		return result, err
	}
	defer s.release(user)
	selection := csvDigest(skip)
	if rc.input != inputHash(data, opts) {
		return result, ErrCSVChanged
	}
	if rc.result != nil {
		if rc.selection != selection {
			return result, ErrCSVChanged
		}
		return *rc.result, nil
	}
	d, err := s.review(ctx, data, user, opts)
	if err != nil {
		return result, err
	}
	if rc.review != csvDigest(d.review) {
		return result, ErrCSVChanged
	}
	if !s.reserve(rc, d.review.Count) {
		return result, ErrCSVBusy
	}
	result, err = s.commitCSV(ctx, user, opts, d, skip, rc)
	if err != nil {
		s.reserve(rc, 0)
		return BulkImportResult{}, err
	}
	s.reserve(rc, len(result.Errors)+len(rc.inserted))
	rc.result = &result
	rc.selection = selection
	rc.expires = time.Now().Add(15 * time.Minute)
	return result, nil
}

// ImportCSV retains the single-request API used by existing clients.
func (s *CSVService) ImportCSV(reader io.Reader, user string) (*BulkImportResult, error) {
	return s.ImportContext(context.Background(), reader, user)
}

func (s *CSVService) ImportContext(ctx context.Context, reader io.Reader, user string) (*BulkImportResult, error) {
	data, err := io.ReadAll(io.LimitReader(reader, MaxCSVBytes+1))
	if err != nil {
		return nil, err
	}
	if _, err = s.claim(user, ""); err != nil {
		return nil, err
	}
	defer s.release(user)
	opts := CSVOptions{KeepRepeats: true}
	d, err := s.review(ctx, data, user, opts)
	if err != nil {
		return nil, err
	}
	if len(d.entries) == 0 {
		return nil, ErrCSVMapping
	}
	result, err := s.commitCSV(ctx, user, opts, d, nil, nil)
	return &result, err
}

func (s *CSVService) commitCSV(ctx context.Context, user string, opts CSVOptions, d *csvDraft, skip []int, rc *csvReceipt) (BulkImportResult, error) {
	res := BulkImportResult{TotalProcessed: d.review.Count, Errors: []string{}}
	omitted := map[int]bool{}
	for _, n := range skip {
		if n < 2 || n > d.review.Count+1 {
			return res, ErrCSVSelection
		}
		omitted[n] = true
	}
	selected := make([]*csvEntry, 0, d.review.Ready)
	pins := 0
	for i := range d.entries {
		e := &d.entries[i]
		if e.row.Reason != "" {
			res.Errors = append(res.Errors, fmt.Sprintf("Row %d: %s", e.row.Number, e.row.Reason))
			continue
		}
		if omitted[e.row.Number] {
			continue
		}
		if e.pin != "" {
			pins++
		}
		selected = append(selected, e)
	}
	res.TotalSkipped = res.TotalProcessed - len(selected)
	if len(selected) == 0 {
		if rc != nil {
			return res, ErrCSVSelection
		}
		return res, nil
	}
	if pins > maxCSVProtected {
		return res, ErrCSVPINs
	}
	for _, e := range selected {
		if err := ctx.Err(); err != nil {
			return res, err
		}
		if e.pin != "" {
			hash, err := HashPIN(e.pin)
			if err != nil {
				return res, err
			}
			e.link.PinHash = hash
			e.pin = ""
		}
		e.link.ID = uuid.NewString()
		e.link.CreatedBy = user
	}
	inserted, err := s.insertCSV(ctx, user, opts, d, selected)
	if err != nil {
		return res, err
	}
	res.TotalCreated = len(selected)
	if rc != nil {
		rc.inserted = inserted
		res.UndoUntil = time.Now().Add(5 * time.Minute).Unix()
	}
	if s.linkService.webhooks != nil {
		batch := make([]*models.Link, 0, len(selected))
		for _, e := range selected {
			batch = append(batch, &e.link)
		}
		s.linkService.webhooks.DispatchLinks("link.created", batch, user)
	}
	return res, nil
}

func (s *CSVService) insertCSV(ctx context.Context, user string, opts CSVOptions, d *csvDraft, selected []*csvEntry) (map[string][32]byte, error) {
	// Randomness and JSON hashing do not need the writer lock.
	links := make([]*models.Link, 0, len(selected))
	inserted := make(map[string][32]byte, len(selected))
	made := time.Now().Unix()
	for _, e := range selected {
		link := &e.link
		if link.Slug == "" {
			link.Slug = generateRandomSlug(8)
		}
		if link.Title == "" && !e.keepEmptyTitle {
			link.Title = link.Slug
		}
		link.CreatedAt, link.UpdatedAt = made, made
		links = append(links, link)
		inserted[link.ID] = linkStamp(link)
	}
	l := s.linkService
	l.stateMu.Lock()
	defer l.stateMu.Unlock()
	tx, err := l.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	idx, err := d.index(ctx, tx, user, opts)
	if err != nil {
		return nil, err
	}
	now := time.Now().Unix()
	for _, link := range links {
		if idx.aliases[link.Slug] || idx.forbidden(link) || !opts.KeepRepeats && idx.targets[link.TargetURL] || link.ExpiresAt != nil && *link.ExpiresAt <= now {
			return nil, ErrCSVChanged
		}
	}
	if err := insertLinks(tx, links); err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return nil, ErrCSVChanged
		}
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	// The cache has no negative entries. Avoid evicting frequently visited
	// links just because a user imported thousands of new ones.
	return inserted, nil
}

// Include actual fields, not only the second-resolution updated_at. Edits,
// clicks and a new PIN in the same second must all survive undo.
func linkStamp(link *models.Link) [32]byte {
	return csvDigest(struct {
		Link *models.Link
		PIN  string
	}{link, link.PinHash})
}

func (s *CSVService) UndoCSV(ctx context.Context, user, token string) (BulkImportResult, error) {
	var result BulkImportResult
	if token == "" {
		return result, ErrCSVChanged
	}
	rc, err := s.claim(user, token)
	if err != nil {
		return result, err
	}
	defer s.release(user)
	if rc.result == nil {
		return result, ErrCSVChanged
	}
	result = *rc.result
	if result.Undone {
		return result, nil
	}
	if time.Now().Unix() >= result.UndoUntil {
		return result, ErrCSVChanged
	}
	deleted, err := s.removeUnused(ctx, user, rc.inserted)
	if err != nil {
		return result, err
	}
	result.Undone = true
	result.Removed = len(deleted)
	result.Kept = result.TotalCreated - result.Removed
	rc.result = &result
	rc.inserted = nil
	s.reserve(rc, len(result.Errors))
	if s.linkService.webhooks != nil && len(deleted) > 0 {
		s.linkService.webhooks.DispatchLinks("link.deleted", deleted, user)
	}
	return result, nil
}

func (s *CSVService) removeUnused(ctx context.Context, user string, inserted map[string][32]byte) ([]*models.Link, error) {
	s.linkService.stateMu.Lock()
	defer s.linkService.stateMu.Unlock()
	tx, err := s.linkService.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	ids := make([]string, 0, len(inserted))
	for id := range inserted {
		ids = append(ids, id)
	}
	data, _ := json.Marshal(ids)
	rows, err := tx.QueryContext(ctx, `SELECT l.id,slug,domain,target_url,original_url,title,folder_id,tags,pin_hash,redirect_type,
		expires_at,max_clicks,click_count,last_clicked_at,created_by,is_active,ios_url,android_url,locale_routing,ab_variants,created_at,updated_at
		FROM json_each(?) j CROSS JOIN links l ON l.id=j.value WHERE created_by=? AND click_count=0 AND last_clicked_at IS NULL
		AND NOT EXISTS(SELECT 1 FROM link_favorites WHERE link_id=l.id)
		AND NOT EXISTS(SELECT 1 FROM link_variant_history WHERE link_id=l.id)`, string(data), user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	links, err := scanLinks(rows)
	if err != nil {
		return nil, err
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	ids = ids[:0]
	var deleted []*models.Link
	for i := range links {
		link := &links[i]
		if inserted[link.ID] == linkStamp(link) {
			ids = append(ids, link.ID)
			deleted = append(deleted, link)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	data, _ = json.Marshal(ids)
	res, err := tx.ExecContext(ctx, `DELETE FROM links WHERE id IN (SELECT value FROM json_each(?)) AND created_by=? AND click_count=0`, string(data), user)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil || n != int64(len(ids)) {
		return nil, ErrCSVChanged
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	for _, link := range deleted {
		s.linkService.cache.Delete(link.Domain, link.Slug)
	}
	return deleted, nil
}
