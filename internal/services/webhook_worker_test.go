package services

import (
	"errors"
	"net"
	"net/http"
	"testing"
	"time"
)

// An exact fractional second and arbitrarily long Retry-After values are
// deterministic only at the private scheduling boundary.
func TestWebhookRetrySchedule(t *testing.T) {
	now := time.Unix(1_800_000_000, 25_000_000)
	tests := []struct {
		header  string
		attempt int
		want    int64
	}{
		{"", 1, 2}, {"", 2, 31}, {"0", 1, 2}, {"-8", 1, 2}, {"invalid", 2, 31},
		{" 12 ", 1, 13}, {"12", 2, 31}, {"999999999999999999999", 2, webhookTTL + 1},
		{now.Add(95 * time.Second).UTC().Format(http.TimeFormat), 2, 95},
		{now.Add(-time.Minute).UTC().Format(http.TimeFormat), 1, 2},
	}
	for _, tc := range tests {
		got := nextWebhookAttempt(now, tc.attempt, tc.header)
		if got != now.Unix()+tc.want {
			t.Errorf("header %q, attempt %d: got +%d, want +%d", tc.header, tc.attempt, got-now.Unix(), tc.want)
		}
	}
}

// The resolver seam keeps the test offline and distinguishes permanent vs.
// temporary lookup failures without exporting a production test hook.
func TestWebhookTransientLookupClassification(t *testing.T) {
	original := resolveHost
	t.Cleanup(func() { resolveHost = original })
	for _, tc := range []struct {
		err       error
		temporary bool
	}{
		{&net.DNSError{IsTimeout: true}, true},
		{&net.DNSError{IsTemporary: true}, true},
		{&net.DNSError{IsNotFound: true}, false},
	} {
		resolveHost = func(string) ([]net.IP, error) { return nil, tc.err }
		_, err := ValidateOutboundURL("https://events.example/fixture")
		if !errors.Is(err, ErrInvalidOutboundURL) || errors.Is(err, errTemporaryResolution) != tc.temporary {
			t.Fatal("a failed lookup must always fail validation and only temporary failures may be retried")
		}
	}
}
