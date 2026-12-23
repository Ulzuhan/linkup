package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/Ulzuhan/linkup/internal/services"
)

type BulkHandler struct {
	csvService    *services.CSVService
	authService   *services.AuthService
	apiKeyService *services.APIKeyService
	slots         chan struct{}
}

func NewBulkHandler(csvService *services.CSVService, authService *services.AuthService, apiKeyService *services.APIKeyService) *BulkHandler {
	return &BulkHandler{csvService: csvService, authService: authService, apiKeyService: apiKeyService, slots: make(chan struct{}, 3)}
}

func csvError(w http.ResponseWriter, err error) {
	code := http.StatusBadRequest
	switch err {
	case services.ErrCSVChanged:
		code = http.StatusConflict
	case services.ErrCSVBusy:
		code = http.StatusTooManyRequests
		w.Header().Set("Retry-After", "2")
	case services.ErrCSVSize:
		code = http.StatusRequestEntityTooLarge
	case services.ErrCSVFormat, services.ErrCSVRows, services.ErrCSVMapping, services.ErrCSVFolder, services.ErrCSVPINs, services.ErrCSVSelection:
	default:
		code = http.StatusInternalServerError
		err = errors.New("import_failed")
	}
	sendJSON(w, code, map[string]string{"error": err.Error()})
}

func (h *BulkHandler) Import(action string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		session := getAuthSession(r, h.authService, h.apiKeyService)
		if session == nil {
			sendJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
			return
		}
		user := session.UserID
		w.Header().Set("Referrer-Policy", "no-referrer")
		if action == "undo" {
			var cmd struct {
				Token string `json:"token"`
			}
			if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&cmd) != nil {
				csvError(w, services.ErrCSVChanged)
				return
			}
			res, err := h.csvService.UndoCSV(r.Context(), user, cmd.Token)
			if err != nil {
				csvError(w, err)
				return
			}
			sendJSON(w, http.StatusOK, res)
			return
		}
		select {
		case h.slots <- struct{}{}:
			defer func() { <-h.slots }()
		default:
			csvError(w, services.ErrCSVBusy)
			return
		}
		// ParseMultipartForm only limits RAM, not the incoming request.
		r.Body = http.MaxBytesReader(w, r.Body, services.MaxCSVBytes+(1<<20))
		if err := r.ParseMultipartForm(services.MaxCSVBytes + (1 << 20)); err != nil {
			var tooBig *http.MaxBytesError
			if errors.As(err, &tooBig) {
				csvError(w, services.ErrCSVSize)
			} else {
				csvError(w, services.ErrCSVFormat)
			}
			return
		}
		defer r.MultipartForm.RemoveAll()
		file, header, err := r.FormFile("file")
		if err != nil {
			csvError(w, services.ErrCSVFormat)
			return
		}
		defer file.Close()
		if header.Size > services.MaxCSVBytes {
			csvError(w, services.ErrCSVSize)
			return
		}
		if action == "" {
			result, err := h.csvService.ImportContext(r.Context(), file, user)
			if err != nil {
				csvError(w, err)
				return
			}
			sendJSON(w, http.StatusOK, result)
			return
		}
		var opts services.CSVOptions
		var skipped []int
		if raw := r.PostFormValue("options"); raw != "" && (len(raw) > 800000 || json.Unmarshal([]byte(raw), &opts) != nil) {
			csvError(w, services.ErrCSVMapping)
			return
		}
		if raw := r.PostFormValue("skip"); raw != "" && (len(raw) > 100000 || json.Unmarshal([]byte(raw), &skipped) != nil) {
			csvError(w, services.ErrCSVSelection)
			return
		}
		data, err := io.ReadAll(file)
		if err != nil {
			csvError(w, services.ErrCSVFormat)
			return
		}
		if action == "preview" {
			preview, err := h.csvService.PreviewCSV(r.Context(), data, user, opts)
			if err != nil {
				csvError(w, err)
				return
			}
			sendJSON(w, http.StatusOK, preview)
			return
		}
		result, err := h.csvService.ConfirmCSV(r.Context(), data, user, opts, r.PostFormValue("token"), skipped)
		if err != nil {
			csvError(w, err)
			return
		}
		sendJSON(w, http.StatusOK, result)
	}
}

func (h *BulkHandler) ExportCSV(w http.ResponseWriter, r *http.Request) {
	session := getAuthSession(r, h.authService, h.apiKeyService)
	if session == nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	q := r.URL.Query()
	format := q.Get("format")
	if format != "" && format != "portable" && format != "stats" {
		csvError(w, services.ErrCSVFormat)
		return
	}
	// An opt-in is bound to the owner rendered in this tab and to one
	// request. A link, a bookmark or a newly signed-in user cannot enable it.
	owners := r.Header.Values("X-LinkUp-Protected-Owner")
	if len(owners) > 0 && (len(owners) != 1 || owners[0] == "" || owners[0] != session.UserID || format != "portable" || q.Get("scope") != "mine" || r.Header.Get("Authorization") != "") {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	name := format
	if name == "" {
		name = "export"
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="linkup-%s-%s.csv"`, name, time.Now().UTC().Format("20060102-150405")))
	var err error
	if len(owners) == 1 {
		err = h.csvService.ExportOwnerMigration(r.Context(), w, session.UserID, q.Get("folder"))
	} else {
		err = h.csvService.ExportContext(r.Context(), w, session.UserID, session.IsAdmin && q.Get("scope") != "mine", format, q.Get("folder"))
	}
	if err != nil {
		// Never append an error string as a data row or serve a truncated
		// export as a successful download.
		panic(http.ErrAbortHandler)
	}
}
