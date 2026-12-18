package main

import (
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"time"
)

// The container probe must never start a second writer, read credentials or
// follow a redirect. Probe only the listener on this container's loopback.
func healthy(port string) bool {
	if port == "" {
		port = "3464"
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return false
	}
	client := &http.Client{
		Timeout:   2 * time.Second,
		Transport: &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	res, err := client.Get("http://127.0.0.1:" + strconv.FormatUint(n, 10) + "/healthz")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 1025))
	var status struct{ Status, Service, SQLite string }
	return err == nil && len(body) <= 1024 && json.Unmarshal(body, &status) == nil &&
		status.Status == "healthy" && status.Service == "linkup" && status.SQLite == "ready"
}
