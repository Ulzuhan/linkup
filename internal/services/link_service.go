package services

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/Ulzuhan/linkup/internal/database"
	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/google/uuid"
)

var (
	ErrLinkNotFound = errors.New("link not found")
	ErrLinkEnded    = errors.New("link has expired or reached click limit")
	ErrPINRequired  = errors.New("link requires a valid PIN")
	slugRegex       = regexp.MustCompile(`^[a-zA-Z0-9_-]{2,64}$`)
	reservedSlugs   = map[string]bool{
		"api":         true,
		"auth":        true,
		"preview":     true,
		"pin":         true,
		"static":      true,
		"assets":      true,
		"dashboard":   true,
		"settings":    true,
		"health":      true,
		"healthz":     true,
		"favicon.ico": true,
		"robots.txt":  true,
		"login":       true,
		"logout":      true,
		"admin":       true,
	}
	charset = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ" // base56
)

type LinkService struct {
	// Keep database reads and cache publication ordered with owner mutations.
	// A click must never republish the snapshot it read before a pause/delete.
	stateMu     sync.RWMutex
	libraryUndo map[string]libraryUndo // guarded by stateMu
	db          *database.DB
	cache       *LinkCache
	webhooks    *WebhookService
	ownHost     string
}

func NewLinkService(db *database.DB, cache *LinkCache, webhooks *WebhookService, ownHost string) *LinkService {
	return &LinkService{
		db:       db,
		cache:    cache,
		webhooks: webhooks,
		ownHost:  ownHost,
	}
}

// Create creates a new shortened link with cleaned target URL and smart routing
func (s *LinkService) Create(req models.CreateLinkRequest, createdBy string) (*models.Link, []string, error) {
	// 1. Clean and sanitize URL
	cleanTarget, strippedParams, err := CleanURL(req.URL, s.ownHost)
	if err != nil {
		return nil, nil, err
	}

	// 2. Check if destination domain is blocked
	if err := s.checkDomainBlocked(cleanTarget); err != nil {
		return nil, nil, err
	}

	// 3. Clean optional iOS / Android / A-B URLs
	var cleanIOS, cleanAndroid string
	if req.IOSURL != "" {
		c, _, err := CleanURL(req.IOSURL, s.ownHost)
		if err == nil {
			cleanIOS = c
		}
	}
	if req.AndroidURL != "" {
		c, _, err := CleanURL(req.AndroidURL, s.ownHost)
		if err == nil {
			cleanAndroid = c
		}
	}

	routes, err := s.cleanLocales(req.LocaleRouting)
	if err != nil {
		return nil, nil, err
	}
	variants, err := s.cleanVariants(req.ABVariants, nil)
	if err != nil {
		return nil, nil, err
	}

	domain := strings.ToLower(strings.TrimSpace(req.Domain))

	// bcrypt must not hold up unrelated redirects while a link is created.
	var pinHash string
	hasPIN := false
	if strings.TrimSpace(req.PIN) != "" {
		h, err := HashPIN(strings.TrimSpace(req.PIN))
		if err != nil {
			return nil, nil, fmt.Errorf("failed to hash PIN: %w", err)
		}
		pinHash = h
		hasPIN = true
	}

	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	if req.FolderID != nil {
		id := strings.TrimSpace(*req.FolderID)
		req.FolderID = nil
		if id != "" {
			var owner string
			if err := s.db.QueryRow(`SELECT created_by FROM folders WHERE id=?`, id).Scan(&owner); err != nil || owner != createdBy {
				return nil, nil, fmt.Errorf("folder not found")
			}
			req.FolderID = &id
		}
	}
	// 4. Determine slug
	slug := strings.TrimSpace(req.CustomSlug)
	if slug != "" {
		if err := s.ValidateCustomSlug(slug); err != nil {
			return nil, nil, err
		}
		// Check uniqueness within domain
		existing, err := s.GetBySlugExact(domain, slug)
		if err == nil && existing != nil {
			return nil, nil, fmt.Errorf("slug '%s' is already in use for this domain", slug)
		}
	} else {
		generatedSlug, err := s.generateUniqueSlug(domain)
		if err != nil {
			return nil, nil, fmt.Errorf("failed to generate unique slug: %w", err)
		}
		slug = generatedSlug
	}

	// 5. Expiration & Click Budget
	var expiresAt *int64
	if req.ExpiresAt != nil && *req.ExpiresAt > 0 {
		expiresAt = req.ExpiresAt
	} else if req.ExpiresInHours != nil && *req.ExpiresInHours > 0 {
		t := time.Now().Add(time.Duration(*req.ExpiresInHours) * time.Hour).Unix()
		expiresAt = &t
	}

	redirectType := 302
	if req.RedirectType == 301 {
		redirectType = 301
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = slug
	}

	now := time.Now().Unix()
	link := &models.Link{
		ID:            uuid.New().String(),
		Slug:          slug,
		Domain:        domain,
		TargetURL:     cleanTarget,
		OriginalURL:   req.URL,
		Title:         title,
		FolderID:      req.FolderID,
		Tags:          req.Tags,
		HasPIN:        hasPIN,
		PinHash:       pinHash,
		RedirectType:  redirectType,
		ExpiresAt:     expiresAt,
		MaxClicks:     req.MaxClicks,
		ClickCount:    0,
		CreatedBy:     createdBy,
		IsActive:      true,
		IOSURL:        cleanIOS,
		AndroidURL:    cleanAndroid,
		LocaleRouting: routes,
		ABVariants:    variants,
		CreatedAt:     now,
		UpdatedAt:     now,
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()
	if err = insertLinks(tx, []*models.Link{link}); err != nil {
		return nil, nil, err
	}
	if err = s.webhooks.commit(context.Background(), tx, "link.created", link.CreatedBy, []*models.Link{link}); err != nil {
		return nil, nil, err
	}

	// Store in cache
	s.cache.Set(link.Domain, link.Slug, link)

	return link, strippedParams, nil
}

// Resolve is a read-only check. Only Open authorizes a redirect.
func (s *LinkService) Resolve(domain, slug string) (*models.Link, error) {
	s.stateMu.RLock()
	defer s.stateMu.RUnlock()
	return s.resolveLocked(domain, slug)
}

func (s *LinkService) resolveLocked(domain, slug string) (*models.Link, error) {
	link, ok := s.cache.Get(domain, slug)
	if !ok {
		// GetBySlugRaw checks the exact domain before falling back to the root.
		var err error
		link, err = s.GetBySlugRaw(domain, slug)
		if err != nil {
			return nil, err
		}
		s.cache.Set(link.Domain, link.Slug, link)
	}
	if link.IsExpired() {
		return link, ErrLinkEnded
	}
	return link, nil
}

// Open accounts for one redirect before its Location can be sent. The same
// lock orders edits, deletes, routing and cache publication. A PIN comparison
// happens outside the lock, so its proof must still match this exact link.
func (s *LinkService) Open(ctx context.Context, domain, slug string, verified *models.Link, route func(*models.Link) (string, string)) (*models.Link, string, error) {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, "", err
	}
	link, err := s.resolveLocked(domain, slug)
	if err != nil {
		return link, "", err
	}
	if link.HasPIN || verified != nil {
		if verified == nil || !link.HasPIN || link.ID != verified.ID || link.PinHash != verified.PinHash {
			return nil, "", ErrPINRequired
		}
	}

	target, variant := link.TargetURL, ""
	if !link.HasPIN && route != nil {
		target, variant = route(link)
	}

	// The counter, timestamp, optional A/B result and UTC bucket commit together.
	// Recheck the time *in* SQLite, including time spent waiting for a writer.
	const guard = ` WHERE id = ? AND click_count = ? AND is_active = 1
        AND (expires_at IS NULL OR expires_at <= 0 OR expires_at > unixepoch())
        AND (max_clicks IS NULL OR max_clicks <= 0 OR click_count < max_clicks)`
	const update = `UPDATE links SET click_count = click_count + 1, last_clicked_at = unixepoch()`
	var now int64
	assigned := ""
	query := update + guard
	args := []any{link.ID, link.ClickCount}
	if !link.HasPIN && len(link.ABVariants) > 0 {
		// The cache and an in-flight webhook may still reference the old slice.
		for i, v := range link.ABVariants {
			if v.Name != variant || v.TargetURL != target {
				continue
			}
			link.ABVariants = slices.Clone(link.ABVariants)
			link.ABVariants[i].ClickCount++
			variants, err := json.Marshal(link.ABVariants)
			if err != nil {
				return nil, "", err
			}
			query = update + ", ab_variants = ?" + guard
			args = []any{string(variants), link.ID, link.ClickCount}
			assigned = v.Name
			break
		}
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", err
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, query+" RETURNING last_clicked_at", args...).Scan(&now)
	if err != nil {
		tx.Rollback()
		s.cache.Delete(link.Domain, slug)
		if !errors.Is(err, sql.ErrNoRows) {
			return nil, "", err
		}
		if current, lookupErr := s.resolveLocked(domain, slug); lookupErr != nil {
			return current, "", lookupErr
		}
		return nil, "", errors.New("link changed while recording click")
	}
	if err := countDay(ctx, tx, link.ID, now, assigned, link.ClickCount+1); err != nil {
		return nil, "", err
	}
	link.ClickCount++
	link.LastClickedAt = &now
	if link.MaxClicks != nil && *link.MaxClicks > 0 && link.ClickCount == *link.MaxClicks {
		err = s.webhooks.commit(ctx, tx, "link.self_destructed", link.CreatedBy, []*models.Link{link})
	} else {
		err = tx.Commit()
	}
	if err != nil {
		s.cache.Delete(link.Domain, slug)
		return nil, "", err
	}
	s.cache.Set(link.Domain, slug, link)
	return link, target, nil
}

func (s *LinkService) GetBySlugExact(domain, slug string) (*models.Link, error) {
	query := `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
		expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
		FROM links WHERE slug = ? AND domain = ? LIMIT 1`
	return scanLink(s.db.QueryRow(query, slug, domain))
}

func (s *LinkService) GetBySlugRaw(domain, slug string) (*models.Link, error) {
	var query string
	var row *sql.Row

	if domain != "" {
		query = `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
			expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
			FROM links WHERE slug = ? AND (domain = ? OR domain = '') ORDER BY domain DESC LIMIT 1`
		row = s.db.QueryRow(query, slug, domain)
	} else {
		query = `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
			expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
			FROM links WHERE slug = ? AND domain = '' LIMIT 1`
		row = s.db.QueryRow(query, slug)
	}

	return scanLink(row)
}

func (s *LinkService) GetByID(id string) (*models.Link, error) {
	query := `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
		expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
		FROM links WHERE id = ?`

	return scanLink(s.db.QueryRow(query, id))
}

func (s *LinkService) ListByUser(username string, isAdmin bool) ([]models.Link, error) {
	var query string
	var rows *sql.Rows
	var err error

	if isAdmin {
		query = `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
			expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
			FROM links ORDER BY created_at DESC, rowid ASC`
		rows, err = s.db.Query(query)
	} else {
		query = `SELECT id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
			expires_at, max_clicks, click_count, last_clicked_at, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
			FROM links WHERE created_by = ? ORDER BY created_at DESC, rowid ASC`
		rows, err = s.db.Query(query, username)
	}

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanLinks(rows)
}

func (s *LinkService) Update(id string, req models.UpdateLinkRequest, username string, isAdmin bool) (*models.Link, error) {
	var newHash string
	if req.PIN != nil && *req.PIN != "" {
		var err error
		newHash, err = HashPIN(*req.PIN)
		if err != nil {
			return nil, err
		}
	}
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	link, err := s.GetByID(id)
	if err != nil {
		return nil, err
	}

	if !isAdmin && link.CreatedBy != username {
		return nil, fmt.Errorf("unauthorized to edit this link")
	}

	if req.TargetURL != nil {
		cleanTarget, _, err := CleanURL(*req.TargetURL, s.ownHost)
		if err != nil {
			return nil, err
		}
		if err := s.checkDomainBlocked(cleanTarget); err != nil {
			return nil, err
		}
		link.TargetURL = cleanTarget
	}

	if req.Title != nil {
		link.Title = strings.TrimSpace(*req.Title)
	}

	if req.FolderID != nil {
		// "" means no folder. Anything else has to be a folder of this
		// person's: a folder id is not a secret, and moving a link into
		// somebody else's folder would make it appear in their view.
		if id := strings.TrimSpace(*req.FolderID); id == "" {
			link.FolderID = nil
		} else {
			var owner string
			err := s.db.QueryRow(`SELECT created_by FROM folders WHERE id = ?`, id).Scan(&owner)
			if err != nil || (!isAdmin && owner != username) {
				return nil, fmt.Errorf("folder not found")
			}
			link.FolderID = &id
		}
	}

	if req.Tags != nil {
		link.Tags = *req.Tags
	}

	if req.PIN != nil {
		link.PinHash = newHash
		link.HasPIN = newHash != ""
	}

	if req.ExpiresInHours != nil {
		if *req.ExpiresInHours > 0 {
			t := time.Now().Add(time.Duration(*req.ExpiresInHours) * time.Hour).Unix()
			link.ExpiresAt = &t
		} else {
			link.ExpiresAt = nil
		}
	} else if req.ExpiresAt != nil {
		if *req.ExpiresAt > 0 {
			link.ExpiresAt = req.ExpiresAt
		} else {
			link.ExpiresAt = nil
		}
	}

	if req.MaxClicks != nil {
		if *req.MaxClicks > 0 {
			link.MaxClicks = req.MaxClicks
		} else {
			link.MaxClicks = nil
		}
	}

	if req.RedirectType != nil {
		if *req.RedirectType != 301 && *req.RedirectType != 302 {
			return nil, fmt.Errorf("redirect type must be 301 or 302")
		}
		link.RedirectType = *req.RedirectType
	}

	if req.IsActive != nil {
		link.IsActive = *req.IsActive
	}

	// The per-device targets go through the same cleaner as the main one;
	// an empty string clears them.
	if req.IOSURL != nil {
		link.IOSURL = ""
		if u := strings.TrimSpace(*req.IOSURL); u != "" {
			c, _, err := CleanURL(u, s.ownHost)
			if err != nil {
				return nil, fmt.Errorf("iOS target: %w", err)
			}
			link.IOSURL = c
		}
	}
	if req.AndroidURL != nil {
		link.AndroidURL = ""
		if u := strings.TrimSpace(*req.AndroidURL); u != "" {
			c, _, err := CleanURL(u, s.ownHost)
			if err != nil {
				return nil, fmt.Errorf("Android target: %w", err)
			}
			link.AndroidURL = c
		}
	}
	if req.LocaleRouting != nil {
		link.LocaleRouting, err = s.cleanLocales(*req.LocaleRouting)
		if err != nil {
			return nil, err
		}
	}
	previous := link.ABVariants
	if req.ABVariants != nil {
		link.ABVariants, err = s.cleanVariants(*req.ABVariants, link.ABVariants)
		if err != nil {
			return nil, err
		}
	}

	link.UpdatedAt = time.Now().Unix()

	tagsJSON, _ := json.Marshal(link.Tags)
	localeJSON, _ := json.Marshal(link.LocaleRouting)
	variantsJSON, _ := json.Marshal(link.ABVariants)

	query := `UPDATE links SET target_url = ?, title = ?, folder_id = ?, tags = ?, pin_hash = ?,
		expires_at = ?, max_clicks = ?, is_active = ?, ios_url = ?, android_url = ?, locale_routing = ?, ab_variants = ?, redirect_type = ?, updated_at = ? WHERE id = ?`
	activeInt := 0
	if link.IsActive {
		activeInt = 1
	}

	// Open updates per-variant counts under stateMu. Retire the exact
	// snapshot read under that lock, never counts supplied by the browser.
	write := s.db.Exec
	var tx *sql.Tx
	if req.ABVariants != nil && !slices.Equal(previous, link.ABVariants) {
		tx, err = s.db.Begin()
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		if err := archiveRemoved(tx, link.ID, previous, link.ABVariants); err != nil {
			return nil, err
		}
		if err := database.ReplaceSplit(tx, link.ID, link.UpdatedAt, link.ABVariants); err != nil {
			return nil, err
		}
		write = tx.Exec
	}
	_, err = write(query,
		link.TargetURL, link.Title, link.FolderID, string(tagsJSON), link.PinHash,
		link.ExpiresAt, link.MaxClicks, activeInt, link.IOSURL, link.AndroidURL,
		string(localeJSON), string(variantsJSON), link.RedirectType, link.UpdatedAt, link.ID,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to update link: %w", err)
	}
	if tx != nil {
		if err := tx.Commit(); err != nil {
			return nil, err
		}
	}

	s.cache.Set(link.Domain, link.Slug, link)
	return link, nil
}

func (s *LinkService) Delete(id, username string, isAdmin bool) error {
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	link, err := s.GetByID(id)
	if err != nil {
		return err
	}

	if !isAdmin && link.CreatedBy != username {
		return fmt.Errorf("unauthorized to delete this link")
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`DELETE FROM links WHERE id=? AND created_by=?`, id, link.CreatedBy)
	if err != nil {
		return fmt.Errorf("failed to delete link: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return ErrLinkNotFound
	}
	if err = s.webhooks.commit(context.Background(), tx, "link.deleted", link.CreatedBy, []*models.Link{link}); err != nil {
		return err
	}
	s.cache.Delete(link.Domain, link.Slug)
	return nil
}

// Device, language and variant destinations must follow the same tracking
// policy as the main URL, both when a link is created and when it is edited.
func (s *LinkService) cleanLocales(in map[string]string) (map[string]string, error) {
	if len(in) == 0 {
		return nil, nil
	}
	out := make(map[string]string, len(in))
	for name, raw := range in {
		locale := strings.ToLower(strings.TrimSpace(name))
		if _, exists := out[locale]; locale == "" || exists {
			return nil, errors.New("invalid or duplicate locale")
		}
		clean, _, err := CleanURL(raw, s.ownHost)
		if err != nil {
			return nil, fmt.Errorf("locale target: %w", err)
		}
		out[locale] = clean
	}
	return out, nil
}

func (s *LinkService) cleanVariants(in, existing []models.ABVariant) ([]models.ABVariant, error) {
	if len(in) == 0 {
		return nil, nil
	}
	// Client counters can be stale even if the editor reloaded them a moment
	// ago. Use current counts by name under the same lock as Open.
	counts := make(map[string]int, len(existing))
	for _, v := range existing {
		counts[v.Name] = v.ClickCount
	}
	seen := make(map[string]bool, len(in))
	out := slices.Clone(in)
	for i := range out {
		v := &out[i]
		v.Name = strings.TrimSpace(v.Name)
		if v.Name == "" || seen[v.Name] {
			return nil, errors.New("invalid or duplicate variant name")
		}
		seen[v.Name] = true
		clean, _, err := CleanURL(v.TargetURL, s.ownHost)
		if err != nil {
			return nil, fmt.Errorf("variant target: %w", err)
		}
		v.TargetURL = clean
		v.ClickCount = counts[v.Name]
	}
	return out, nil
}

func (s *LinkService) ValidateCustomSlug(slug string) error {
	if len(slug) < 2 || len(slug) > 64 {
		return fmt.Errorf("custom slug must be between 2 and 64 characters")
	}
	if !slugRegex.MatchString(slug) {
		return fmt.Errorf("custom slug can only contain letters, numbers, hyphens, and underscores")
	}
	if reservedSlugs[strings.ToLower(slug)] {
		return fmt.Errorf("slug '%s' is a reserved system path", slug)
	}
	return nil
}

func (s *LinkService) generateUniqueSlug(domain string) (string, error) {
	for attempt := 0; attempt < 10; attempt++ {
		slug := generateRandomSlug(6)
		if reservedSlugs[strings.ToLower(slug)] {
			continue
		}
		existing, err := s.GetBySlugRaw(domain, slug)
		if err != nil || existing == nil {
			return slug, nil
		}
	}
	return generateRandomSlug(8), nil
}

func generateRandomSlug(length int) string {
	b := make([]byte, length)
	charsetLen := big.NewInt(int64(len(charset)))
	for i := 0; i < length; i++ {
		num, err := rand.Int(rand.Reader, charsetLen)
		if err != nil {
			b[i] = charset[i%len(charset)]
		} else {
			b[i] = charset[num.Int64()]
		}
	}
	return string(b)
}

func scanLink(row *sql.Row) (*models.Link, error) {
	var l models.Link
	var pinHash, tagsStr, localeStr, variantsStr string
	var isActive int
	err := row.Scan(
		&l.ID, &l.Slug, &l.Domain, &l.TargetURL, &l.OriginalURL, &l.Title, &l.FolderID,
		&tagsStr, &pinHash, &l.RedirectType, &l.ExpiresAt, &l.MaxClicks, &l.ClickCount,
		&l.LastClickedAt, &l.CreatedBy, &isActive, &l.IOSURL, &l.AndroidURL,
		&localeStr, &variantsStr, &l.CreatedAt, &l.UpdatedAt,
	)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrLinkNotFound
		}
		return nil, err
	}
	l.PinHash = pinHash
	l.HasPIN = pinHash != ""
	l.IsActive = isActive == 1
	_ = json.Unmarshal([]byte(tagsStr), &l.Tags)
	_ = json.Unmarshal([]byte(localeStr), &l.LocaleRouting)
	_ = json.Unmarshal([]byte(variantsStr), &l.ABVariants)
	return &l, nil
}

func scanLinks(rows *sql.Rows) ([]models.Link, error) {
	var links []models.Link
	for rows.Next() {
		var l models.Link
		var pinHash, tagsStr, localeStr, variantsStr string
		var isActive int
		if err := rows.Scan(
			&l.ID, &l.Slug, &l.Domain, &l.TargetURL, &l.OriginalURL, &l.Title, &l.FolderID,
			&tagsStr, &pinHash, &l.RedirectType, &l.ExpiresAt, &l.MaxClicks, &l.ClickCount,
			&l.LastClickedAt, &l.CreatedBy, &isActive, &l.IOSURL, &l.AndroidURL,
			&localeStr, &variantsStr, &l.CreatedAt, &l.UpdatedAt,
		); err != nil {
			return nil, err
		}
		l.PinHash = pinHash
		l.HasPIN = pinHash != ""
		l.IsActive = isActive == 1
		_ = json.Unmarshal([]byte(tagsStr), &l.Tags)
		_ = json.Unmarshal([]byte(localeStr), &l.LocaleRouting)
		_ = json.Unmarshal([]byte(variantsStr), &l.ABVariants)
		links = append(links, l)
	}
	return links, nil
}

func (s *LinkService) checkDomainBlocked(targetURL string) error {
	parsed, err := url.Parse(targetURL)
	if err != nil {
		return err
	}
	domain := strings.ToLower(parsed.Hostname())

	var count int
	query := `SELECT COUNT(*) FROM blocked_domains WHERE domain = ?`
	_ = s.db.QueryRow(query, domain).Scan(&count)
	if count > 0 {
		return fmt.Errorf("destination domain '%s' has been quarantined by policy", domain)
	}
	return nil
}

// A batch and a single create use the same writes, in the same transaction.
// Group forty records per statement (840 parameters, below SQLite's historic
// limit of 999) to spend less time blocking unrelated redirects.
func insertLinks(tx *sql.Tx, links []*models.Link) error {
	const columns = `INSERT INTO links (
		id, slug, domain, target_url, original_url, title, folder_id, tags, pin_hash, redirect_type,
		expires_at, max_clicks, click_count, created_by, is_active, ios_url, android_url, locale_routing, ab_variants, created_at, updated_at
	) VALUES `
	const row = `(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
	const measure = `INSERT INTO link_measurement(link_id,started_at,accounted) VALUES `
	for group := range slices.Chunk(links, 40) {
		args := make([]any, 0, len(group)*21)
		stamps := make([]any, 0, len(group)*2)
		for _, link := range group {
			tags, _ := json.Marshal(link.Tags)
			locales, _ := json.Marshal(link.LocaleRouting)
			variants, _ := json.Marshal(link.ABVariants)
			args = append(args,
				link.ID, link.Slug, link.Domain, link.TargetURL, link.OriginalURL, link.Title,
				link.FolderID, string(tags), link.PinHash, link.RedirectType, link.ExpiresAt, link.MaxClicks,
				link.ClickCount, link.CreatedBy, link.IsActive, link.IOSURL, link.AndroidURL, string(locales), string(variants),
				link.CreatedAt, link.UpdatedAt)
			stamps = append(stamps, link.ID, link.CreatedAt)
		}
		if _, err := tx.Exec(columns+row+strings.Repeat(","+row, len(group)-1), args...); err != nil {
			return fmt.Errorf("failed to save link to database: %w", err)
		}
		if _, err := tx.Exec(measure+"(?,?,0)"+strings.Repeat(",(?,?,0)", len(group)-1), stamps...); err != nil {
			return err
		}
		for _, link := range group {
			if len(link.ABVariants) > 0 {
				if err := database.ReplaceSplit(tx, link.ID, link.CreatedAt, link.ABVariants); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
