package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/Ulzuhan/linkup/internal/models"
	"github.com/Ulzuhan/linkup/internal/services"
	"github.com/Ulzuhan/linkup/internal/web"
	"github.com/go-chi/chi/v5"
)

// A preview is a hint, never proof of a person's identity. Treat an
// unmarked GET normally. Do not keep the headers or send them to the target.
// Match QR-Forge's product and purpose tokens. A recognised unfurl must
// leave the last admission available even after following a printed /r/ URL.
func previewSeparator(c rune) bool {
	switch c {
	case ' ', '\t', ',', ';', '(', ')':
		return true
	}
	return false
}

func isSpeculative(r *http.Request) bool {
	for _, name := range []string{"Sec-Purpose", "Purpose", "X-Purpose", "X-Moz"} {
		for _, value := range r.Header.Values(name) {
			for token := range strings.FieldsFuncSeq(value, previewSeparator) {
				switch strings.ToLower(token) {
				case "prefetch", "prerender", "preview":
					return true
				}
			}
		}
	}
	return false
}

func isLinkPreview(r *http.Request) bool {
	ua := strings.ToLower(strings.TrimSpace(r.UserAgent()))
	// In-app browsers may mention WhatsApp in an ordinary Mozilla UA.
	if ua == "whatsapp" || strings.HasPrefix(ua, "whatsapp/") {
		return r.Header.Get("Sec-Fetch-User") != "?1"
	}
	for token := range strings.FieldsFuncSeq(ua, previewSeparator) {
		product, _, _ := strings.Cut(token, "/")
		switch product {
		case "slackbot", "slackbot-linkexpanding", "slack-imgproxy", "telegrambot", "discordbot", "twitterbot",
			"facebookexternalhit", "facebot", "linkedinbot", "skypeuripreview", "microsoftpreview",
			"teamsbot", "applebot", "meta-externalagent", "meta-externalfetcher",
			"googlebot", "googlebot-image", "google-inspectiontool", "bingbot", "bingpreview",
			"pinterestbot", "redditbot", "snapchaturlpreview", "signalbot":
			return true
		}
	}
	return false
}

func linkLanguage(r *http.Request) string {
	lang := strings.ToLower(strings.TrimSpace(strings.SplitN(r.Header.Get("Accept-Language"), ",", 2)[0]))
	lang, _, _ = strings.Cut(lang, ";")
	lang, _, _ = strings.Cut(lang, "-")
	return lang
}

// Anonymous cards contain no target, alias, owner, PIN status, cookies,
// external resources or automatic navigation. Only static strings go here.
func previewCard(w http.ResponseWriter, r *http.Request) {
	lang := linkLanguage(r)
	var message string
	switch lang {
	case "es":
		message = "Abre el enlace en tu navegador para continuar."
	case "fr":
		message = "Ouvrez le lien dans votre navigateur pour continuer."
	case "de":
		message = "Öffne den Link im Browser, um fortzufahren."
	default:
		lang = "en"
		message = "Open this link in your browser to continue."
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Language", lang)
	_, _ = fmt.Fprintf(w, `<!doctype html><html lang="%s"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LinkUp</title><meta property="og:title" content="LinkUp"><meta name="description" content="%s"><meta property="og:description" content="%s"></head><body><main><h1>LinkUp</h1><p>%s</p></main></body></html>`, lang, message, message, message)
}

// Guard every public link surface, including explicit previews and PINs.
// A speculative fetch must not be reused as the response to a later visit.
func (h *RedirectHandler) linkRequest(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-cache, no-store, must-revalidate")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")
		if r.Method == http.MethodHead {
			_, err := h.linkService.Resolve(extractDomain(r.Host, h.cfg.PublicHost, h.cfg.DefaultDomain), chi.URLParam(r, "slug"))
			if err != nil {
				w.WriteHeader(linkStatus(err))
			} else {
				w.WriteHeader(http.StatusOK)
			}
			return
		}
		if isSpeculative(r) {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if isLinkPreview(r) {
			previewCard(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func linkStatus(err error) int {
	switch {
	case errors.Is(err, services.ErrLinkNotFound):
		return http.StatusNotFound
	case errors.Is(err, services.ErrLinkEnded):
		return http.StatusGone
	default:
		return http.StatusServiceUnavailable
	}
}

func linkError(w http.ResponseWriter, renderer *web.Renderer, user models.UserSession, qr string, link *models.Link, err error) {
	code := linkStatus(err)
	state := ""
	title, message := "Temporarily unavailable", "Please try again in a moment."
	switch code {
	case http.StatusNotFound:
		title, message = "Link Not Found", "The shortened link you requested does not exist or has been removed."
	case http.StatusGone:
		title, message = "Link Expired", link.ExpiryReason()
		state = link.Availability()
	default:
		w.Header().Set("Retry-After", "3")
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(code)
	_ = renderer.Render(w, "error.html", map[string]interface{}{
		"User": user, "Title": title, "Heading": fmt.Sprintf("%d - %s", code, title),
		"Message": message, "StatusCode": code, "State": state, "QRForgeURL": qr,
	})
}

func redirectTarget(w http.ResponseWriter, r *http.Request, target string, code int) {
	if code != http.StatusMovedPermanently && code != http.StatusFound {
		code = http.StatusFound
	}
	http.Redirect(w, r, target, code)
}
