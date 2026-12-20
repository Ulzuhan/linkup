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
	Delivery  *WebhookDelivery `json:"delivery,omitempty"`
}

// Ephemeral operational feedback only. Do not retain payloads, visitor
// information, addresses, credentials or downstream response bodies.
type WebhookDelivery struct {
	At       int64  `json:"at"`
	Event    string `json:"event"`
	Status   int    `json:"status"`
	Attempts int    `json:"attempts"`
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
