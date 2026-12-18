package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestContainerHealth(t *testing.T) {
	const ready = `{"status":"healthy","service":"linkup","sqlite":"ready"}`
	for _, tc := range []struct {
		name string
		code int
		body string
		want bool
	}{
		{"ready", 200, ready, true},
		{"busy", 503, ready, false},
		{"wrong service", 200, strings.Replace(ready, "linkup", "other", 1), false},
		{"no sqlite", 200, `{"status":"healthy","service":"linkup"}`, false},
		{"redirect", 302, ready, false},
		{"bad body", 200, ready + "?", false},
		{"too large", 200, ready + strings.Repeat(" ", 1024), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "GET" || r.URL.RequestURI() != "/healthz" || r.Header.Get("Authorization") != "" {
					t.Error("unexpected probe request")
				}
				if tc.code == 302 {
					w.Header().Set("Location", "/other")
				}
				w.WriteHeader(tc.code)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			port := strings.TrimPrefix(server.URL, "http://127.0.0.1:")
			if healthy(port) != tc.want {
				t.Fatalf("expected healthy=%t", tc.want)
			}
		})
	}
	for _, port := range []string{"0", "65536", "-2", "80/path", "80@other.invalid"} {
		if healthy(port) {
			t.Fatal("unexpected success with an invalid port")
		}
	}
}
