package services

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
)

var (
	ErrLibraryChanged = errors.New("library selection changed")
	ErrLibraryInvalid = errors.New("invalid library action")
)

type LibraryCommand struct {
	Action   string   `json:"action"`
	Revision string   `json:"revision"`
	IDs      []string `json:"ids"`
	All      bool     `json:"all"`
	Except   []string `json:"except"`
	Folder   string   `json:"folder"`
	Undo     string   `json:"undo"`
}

type LibraryResult struct {
	Changed int    `json:"changed"`
	Undo    string `json:"undo,omitempty"`
}

// Retain only the field needed to undo the last reversible operation.
// Short-lived and subject-bound. No targets, PINs, counters or deleted data.
// Forgetting a receipt on restart is safe.
type libraryUndo struct {
	token, action, target string
	before                map[string]string
	until                 time.Time
}

const maxLibraryBatch = 10000

func (s *LinkService) ChangeLibrary(ctx context.Context, user string, q LibraryQuery, cmd LibraryCommand) (LibraryResult, error) {
	var result LibraryResult
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	undo := cmd.Action == "undo"
	receipt := s.libraryUndo[user]
	if undo {
		if cmd.Undo == "" || cmd.Undo != receipt.token || !time.Now().Before(receipt.until) {
			return result, ErrLibraryChanged
		}
		q = LibraryQuery{} // changed rows may have left the original filter
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	v, rows, err := libraryMatches(ctx, tx, user, q)
	if err != nil {
		return result, err
	}
	if !undo {
		if cmd.Revision != v.Revision || q.Scope != "" && q.Scope != v.Scope {
			return result, ErrLibraryChanged
		}
		receipt, err = planLibraryChange(rows, cmd)
		if err != nil {
			return result, err
		}
	}
	if len(receipt.before) == 0 {
		return result, nil
	}
	folders := map[string]bool{"": true}
	for _, f := range v.Folders[1:] {
		folders[f.ID] = true
	}
	changes := make(map[string]string, len(receipt.before))
	var changedRows []libraryRow
	for _, m := range rows {
		from, ok := receipt.before[m.id]
		if !ok {
			continue
		}
		to := receipt.target
		if undo {
			from, to = to, from
		}
		switch receipt.action {
		case "move":
			if m.folder != from || !folders[to] {
				return result, ErrLibraryChanged
			}
		case "favorite":
			if m.favorite != (from == "1") {
				return result, ErrLibraryChanged
			}
		case "pause", "resume":
			if to == "1" && !m.resumable || to == "0" && m.status != "active" {
				return result, ErrLibraryChanged
			}
		}
		changes[m.id] = to
		changedRows = append(changedRows, m)
	}
	if len(changes) != len(receipt.before) {
		return result, ErrLibraryChanged
	}
	if err := applyLibraryChange(ctx, tx, user, receipt.action, changes); err != nil {
		return result, err
	}
	if err := tx.Commit(); err != nil {
		return result, err
	}
	if receipt.action != "favorite" {
		for _, m := range changedRows {
			s.cache.Delete(m.domain, m.slug)
		}
	}
	result.Changed = len(changes)
	delete(s.libraryUndo, user)
	if !undo {
		if s.libraryUndo == nil {
			s.libraryUndo = make(map[string]libraryUndo)
		}
		now := time.Now()
		for k, r := range s.libraryUndo {
			if !now.Before(r.until) {
				delete(s.libraryUndo, k)
			}
		}
		if len(s.libraryUndo) < 64 {
			receipt.until = now.Add(45 * time.Second)
			receipt.token = uuid.NewString()
			s.libraryUndo[user] = receipt
			result.Undo = receipt.token
		}
	}
	return result, nil
}

func planLibraryChange(rows []libraryRow, cmd LibraryCommand) (libraryUndo, error) {
	p := libraryUndo{action: cmd.Action, before: map[string]string{}}
	if cmd.All && len(cmd.IDs) > 0 || !cmd.All && (len(cmd.IDs) == 0 || len(cmd.Except) > 0) {
		return p, ErrLibraryInvalid
	}
	switch cmd.Action {
	case "move":
		p.target = cmd.Folder
		if p.target == "0" {
			p.target = ""
		}
	case "favorite":
		if cmd.All || len(cmd.IDs) != 1 {
			return p, ErrLibraryInvalid
		}
	case "pause":
		p.target = "0"
	case "resume":
		p.target = "1"
	default:
		return p, ErrLibraryInvalid
	}
	keys := cmd.IDs
	if cmd.All {
		keys = cmd.Except
	}
	selection := make(map[string]bool, len(keys))
	for _, key := range keys {
		if key == "" || selection[key] {
			return p, ErrLibraryInvalid
		}
		selection[key] = true
	}
	for _, m := range rows {
		explicit := selection[m.id]
		delete(selection, m.id)
		if cmd.All == explicit {
			continue
		}
		switch cmd.Action {
		case "favorite":
			p.target = "1"
			p.before[m.id] = "0"
			if m.favorite {
				p.target, p.before[m.id] = "0", "1"
			}
		case "move":
			if m.folder != p.target {
				p.before[m.id] = m.folder
			}
		case "pause":
			if m.status == "active" {
				p.before[m.id] = "1"
			}
		case "resume":
			if m.resumable {
				p.before[m.id] = "0"
			}
		}
		if len(p.before) > maxLibraryBatch {
			return p, ErrLibraryInvalid
		}
	}
	if len(selection) > 0 {
		return p, ErrLibraryChanged
	}
	return p, nil
}

// One write per batch. Check the owner again at the point of mutation, and
// check time inside SQLite after waiting for the writer. Never write back a
// copy of the link or its routing, PIN, last click or A/B counters.
func applyLibraryChange(ctx context.Context, tx *sql.Tx, user, action string, changes map[string]string) error {
	data, err := json.Marshal(changes)
	if err != nil {
		return err
	}
	// Materialize the changed IDs once so SQLite can index them. Rescanning
	// the JSON for every link would hold the redirect lock for quadratic work.
	const changed = `WITH changes AS MATERIALIZED (SELECT key,value FROM json_each(?)) `
	var query string
	switch action {
	case "favorite":
		for _, to := range changes {
			if to == "1" {
				query = `INSERT INTO link_favorites(link_id,user_id)
					SELECT l.id,l.created_by FROM json_each(?) c CROSS JOIN links l ON l.id=c.key WHERE l.created_by=?`
			} else {
				query = `DELETE FROM link_favorites WHERE link_id IN (SELECT key FROM json_each(?)) AND user_id=?`
			}
		}
	case "move":
		query = changed + `UPDATE links SET folder_id=NULLIF(c.value,''),updated_at=unixepoch()
			FROM changes c WHERE links.id=c.key AND created_by=?`
	case "pause", "resume":
		query = changed + `UPDATE links SET is_active=CAST(c.value AS INTEGER),updated_at=unixepoch()
			FROM changes c WHERE links.id=c.key AND created_by=?
			AND (expires_at IS NULL OR expires_at<=0 OR expires_at>unixepoch())
			AND (max_clicks IS NULL OR max_clicks<=0 OR click_count<max_clicks)`
	default:
		return ErrLibraryInvalid
	}
	res, err := tx.ExecContext(ctx, query, string(data), user)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != int64(len(changes)) {
		return ErrLibraryChanged
	}
	return nil
}
