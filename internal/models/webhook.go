package models

type Webhook struct {
	ID        string           `json:"id"`
	UserID    string           `json:"user_id"`
	URL       string           `json:"url"`
	Secret    string           `json:"-"`
	Events    string           `json:"events"`
	IsActive  bool             `json:"is_active"`
	CreatedAt int64            `json:"created_at"`
	Compact   bool             `json:"compact"`
	Pending   int              `json:"pending"`
	Dropped   int              `json:"dropped,omitempty"`
	DroppedAt int64            `json:"dropped_at,omitempty"`
	Delivery  *WebhookDelivery `json:"delivery,omitempty"`
}

// Operational metadata only. Never return the queued body or receiver response.
type WebhookDelivery struct {
	ID        string `json:"id"`
	State     string `json:"state"`
	NextAt    int64  `json:"next_at,omitempty"`
	ExpiresAt int64  `json:"expires_at,omitempty"`
	At        int64  `json:"at"`
	Event     string `json:"event"`
	Status    int    `json:"status"`
	Attempts  int    `json:"attempts"`
}

type CreateWebhookRequest struct {
	URL     string   `json:"url"`
	Secret  string   `json:"secret,omitempty"`
	Events  []string `json:"events"`
	Compact bool     `json:"compact,omitempty"`
}

type UpdateWebhookRequest struct {
	Events   *[]string `json:"events,omitempty"`
	IsActive *bool     `json:"is_active,omitempty"`
	Compact  *bool     `json:"compact,omitempty"`
	Rotate   bool      `json:"rotate,omitempty"`
}

type WebhookPayload struct {
	Event     string      `json:"event"`
	Timestamp int64       `json:"timestamp"`
	Data      interface{} `json:"data"`
}
