package services

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Ulzuhan/linkup/internal/models"
)

// The editor supplies a hypothetical visitor and a draft. Neither a real PIN
// nor a link ID belongs here: this must never authenticate, resolve or open a
// stored link. Numeric variant indexes keep mutable display names out as well.
type SimulationDraft struct {
	Targets   map[string]string `json:"targets"`
	Slug      string            `json:"slug"`
	Device    string            `json:"device"`
	Language  string            `json:"language"`
	Weights   []int             `json:"weights"`
	Pick      string            `json:"pick"`
	Paused    bool              `json:"paused"`
	Protected bool              `json:"protected"`
	Granted   bool              `json:"granted"`
	Expiry    int64             `json:"expiry"`
	Limit     int               `json:"limit"`
	Clicks    int               `json:"clicks"`
}
type Simulation struct {
	State   string              `json:"state"`
	Winner  string              `json:"winner"`
	Clean   map[string]string   `json:"clean"`
	Removed map[string][]string `json:"removed"`
	Errors  map[string]string   `json:"errors"`
}

var editorLanguage = regexp.MustCompile(`^[a-z]{2,8}(-[a-z0-9]{1,8})*$`)

func (s *LinkService) Simulate(in SimulationDraft) Simulation {
	out := Simulation{State: "invalid", Clean: map[string]string{}, Removed: map[string][]string{}, Errors: map[string]string{}}
	if in.Slug != "" && s.ValidateCustomSlug(in.Slug) != nil {
		out.Errors["slug"] = "aliasError"
	}
	if in.Clicks < 0 || in.Limit < 0 || in.Expiry < 0 {
		out.Errors["limit"] = "limitError"
	}
	in.Language = strings.ToLower(strings.TrimSpace(in.Language))
	if in.Language != "" && !editorLanguage.MatchString(in.Language) {
		out.Errors["visitor"] = "invalid"
	}
	visitor := make(http.Header)
	switch in.Device {
	case "ios":
		visitor.Set("User-Agent", "iPhone")
	case "android":
		visitor.Set("User-Agent", "Android")
	case "desktop":
		visitor.Set("User-Agent", "Desktop")
	default:
		out.Errors["visitor"] = "invalid"
	}
	visitor.Set("Accept-Language", in.Language)
	// Use IDs as engine values. Two distinct rules can have identical targets,
	// so matching the resulting URL back to a rule would be ambiguous.
	link := models.Link{TargetURL: "main", LocaleRouting: map[string]string{}}
	if _, ok := in.Targets["main"]; !ok {
		out.Errors["main"] = "empty"
	}
	for key, raw := range in.Targets {
		switch {
		case key == "main":
		case key == "ios":
			link.IOSURL = key
		case key == "android":
			link.AndroidURL = key
		case strings.HasPrefix(key, "lang-") && editorLanguage.MatchString(key[5:]):
			link.LocaleRouting[key[5:]] = key
		case strings.HasPrefix(key, "v"):
			i, err := strconv.Atoi(key[1:])
			if err != nil || i < 0 || i >= len(in.Weights) || "v"+strconv.Itoa(i) != key {
				out.Errors["rules"] = "invalid"
				continue
			}
		default:
			out.Errors["rules"] = "invalid"
			continue
		}
		if strings.TrimSpace(raw) == "" {
			out.Errors[key] = "empty"
			continue
		}
		dest, removed, err := CleanURL(raw, s.ownHost)
		u, parseErr := url.Parse(dest)
		if err != nil || parseErr != nil || u.User != nil || u.Hostname() == "" || strings.ContainsAny(raw, "\r\n\t") {
			out.Errors[key] = "invalid"
			continue
		}
		if key == "main" && s.checkDomainBlocked(dest) != nil {
			out.Errors[key] = "invalid"
			continue
		}
		out.Clean[key] = dest
		if len(removed) > 0 {
			out.Removed[key] = removed
		}
	}
	// Keep the complete weight sum exactly representable in both Go and the editor.
	const maxSafeInteger = 1<<53 - 1
	var totalWeight int64
	for i, weight := range in.Weights {
		key := fmt.Sprintf("v%d", i)
		if _, ok := in.Targets[key]; !ok {
			out.Errors[key] = "empty"
		}
		if weight < 1 || int64(weight) > maxSafeInteger-totalWeight {
			out.Errors["weights"] = "badWeight"
			continue
		}
		totalWeight += int64(weight)
		if in.Pick == "" || key == in.Pick {
			link.ABVariants = append(link.ABVariants, models.ABVariant{Name: key, TargetURL: key, Weight: weight})
		}
	}
	if in.Pick != "" && len(link.ABVariants) == 0 {
		out.Errors["pick"] = "invalid"
	}
	if len(out.Errors) > 0 {
		return out
	}
	switch {
	case in.Paused:
		out.State = "paused"
	case in.Expiry > 0 && time.Now().Unix() >= in.Expiry:
		out.State = "expired"
	case in.Limit > 0 && in.Clicks >= in.Limit:
		out.State = "spent"
	case in.Protected && !in.Granted:
		out.State = "locked"
	case in.Protected:
		// The public PIN handler continues to the primary target after a valid PIN.
		out.State = "ok"
		out.Winner = "main"
	default:
		out.State = "ok"
		out.Winner, _ = NewRouterEngine().ResolveDestination(&http.Request{Header: visitor}, &link)
	}
	return out
}
