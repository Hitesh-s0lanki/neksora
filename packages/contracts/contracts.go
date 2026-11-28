package contracts

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type Event struct {
	SchemaVersion int       `json:"schema_version"`
	ID            string    `json:"event_id"`
	Timestamp     time.Time `json:"timestamp"`
	Type          string    `json:"type"`
	Name          string    `json:"name"`
	Mode          string    `json:"mode"`
	Consent       struct {
		Analytics bool `json:"analytics"`
	} `json:"consent"`
	Properties  map[string]json.RawMessage `json:"properties"`
	Context     map[string]json.RawMessage `json:"context"`
	AnonymousID string                     `json:"anonymous_id,omitempty"`
	UserID      string                     `json:"user_id,omitempty"`
	GroupID     string                     `json:"group_id,omitempty"`
}
type SDK struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}
type Batch struct {
	ProjectKey string    `json:"project_key"`
	SentAt     time.Time `json:"sent_at"`
	SDK        SDK       `json:"sdk"`
	Events     []Event   `json:"events"`
}

// Envelope contains server-resolved scope. A public collection key is never forwarded.
type Envelope struct {
	Version        int       `json:"version"`
	OrganizationID string    `json:"organization_id"`
	ProjectID      string    `json:"project_id"`
	Environment    string    `json:"environment"`
	ReceivedAt     time.Time `json:"received_at"`
	SentAt         time.Time `json:"sent_at"`
	SDK            SDK       `json:"sdk"`
	Events         []Event   `json:"events"`
}

var uuidPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func (b *Batch) Validate(now time.Time, maxEvents int) error {
	if !strings.HasPrefix(b.ProjectKey, "pk_") || len(b.ProjectKey) > 256 {
		return errors.New("invalid project_key")
	}
	if !validTime(b.SentAt, now) {
		return errors.New("sent_at must be within the last 7 days and no more than 5 minutes ahead")
	}
	if b.SDK.Name == "" || len(b.SDK.Name) > 128 || b.SDK.Version == "" || len(b.SDK.Version) > 64 {
		return errors.New("sdk name and version are required")
	}
	if len(b.Events) == 0 || len(b.Events) > maxEvents {
		return fmt.Errorf("events must contain 1 to %d items", maxEvents)
	}
	ids := map[string]bool{}
	for i, e := range b.Events {
		fail := func(msg string) error { return fmt.Errorf("events[%d]: %s", i, msg) }
		if e.SchemaVersion != 1 || !uuidPattern.MatchString(e.ID) || ids[strings.ToLower(e.ID)] {
			return fail("schema_version must be 1 and event_id must be a unique UUID within the batch")
		}
		ids[strings.ToLower(e.ID)] = true
		b.Events[i].ID = strings.ToLower(e.ID)
		if !validTime(e.Timestamp, now) {
			return fail("timestamp outside accepted window")
		}
		if e.Type != "track" && e.Type != "page" && e.Type != "identify" && e.Type != "group" {
			return fail("unsupported type")
		}
		if strings.TrimSpace(e.Name) == "" || len(e.Name) > 200 {
			return fail("name must contain 1 to 200 bytes")
		}
		if !e.Consent.Analytics {
			return fail("analytics collection must be enabled")
		}
		if e.Mode != "anonymous" && e.Mode != "identified" {
			return fail("unsupported mode")
		}
		if e.Mode == "anonymous" && (e.AnonymousID != "" || e.UserID != "" || e.GroupID != "" || e.Type == "identify" || e.Type == "group") {
			return fail("anonymous mode cannot carry persistent identity or identity operations")
		}
		if len(e.AnonymousID) > 256 || len(e.UserID) > 256 || len(e.GroupID) > 256 {
			return fail("identity value exceeds 256 bytes")
		}
		if e.Properties == nil || e.Context == nil {
			return fail("properties and context must be objects")
		}
		raw, _ := json.Marshal(e.Properties)
		if len(raw) > 16384 || len(e.Properties) > 100 || !safeJSON(raw, 0) {
			return fail("properties exceed limits or contain a prohibited sensitive field")
		}
		raw, _ = json.Marshal(e.Context)
		if len(raw) > 16384 || !safeJSON(raw, 0) {
			return fail("context exceeds limits or contains a prohibited sensitive field")
		}
		var page struct {
			URL string `json:"url"`
		}
		if json.Unmarshal(e.Context["page"], &page) != nil {
			return fail("context.page.url is required")
		}
		u, err := url.Parse(page.URL)
		if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil {
			return fail("context.page.url must be an HTTP(S) URL without credentials")
		}
	}
	return nil
}
func validTime(t, now time.Time) bool {
	return !t.IsZero() && !t.Before(now.Add(-7*24*time.Hour)) && !t.After(now.Add(5*time.Minute))
}
func safeJSON(raw []byte, depth int) bool {
	if depth > 8 {
		return false
	}
	var v any
	if json.Unmarshal(raw, &v) != nil {
		return false
	}
	switch x := v.(type) {
	case map[string]any:
		for k, v := range x {
			key := strings.ToLower(strings.NewReplacer("_", "", "-", "").Replace(k))
			switch key {
			case "password", "passwd", "authorization", "cookie", "setcookie", "accesstoken", "refreshtoken", "secret", "creditcard", "cardnumber", "cvv":
				// The SDK preserves sensitive keys with this exact safe sentinel.
				// Reject actual values, including objects or look-alike sentinels.
				if redacted, ok := v.(string); !ok || redacted != "[REDACTED]" {
					return false
				}
			}
			if len(k) > 128 {
				return false
			}
			nested, _ := json.Marshal(v)
			if !safeJSON(nested, depth+1) {
				return false
			}
		}
	case []any:
		if len(x) > 100 {
			return false
		}
		for _, v := range x {
			nested, _ := json.Marshal(v)
			if !safeJSON(nested, depth+1) {
				return false
			}
		}
	}
	return true
}

func ValidOrigin(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.User == nil && u.Path == "" && u.RawQuery == "" && u.Fragment == "" && u.String() == s
}
