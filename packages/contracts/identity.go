package contracts

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode"
)

// CustomerID is a deterministic, tenant-scoped UUIDv8. Its namespace is fixed;
// the same account on multiple devices always resolves to the same customer.
// Email is deliberately excluded. Keep this algorithm in sync with ClickHouse.
func CustomerID(org, project, environment, user string) string {
	sum := sha256.Sum256([]byte("neksora:customer:v1\x00" + strings.ToLower(org) + "\x00" + strings.ToLower(project) + "\x00" + environment + "\x00" + user))
	h := hex.EncodeToString(sum[:])
	return h[:8] + "-" + h[8:12] + "-8" + h[13:16] + "-8" + h[17:20] + "-" + h[20:32]
}

var reserved = map[string]bool{
	"$event_id": true, "$session_id": true, "$session_number": true, "$session_started_at": true,
	"$device_id": true, "distinct_id": true, "$user_id": true, "$customer_id": true, "$is_identified": true,
	"$email": true, "$window_id": true, "$current_url": true, "$pathname": true, "$referrer": true,
	"$browser": true, "$browser_version": true, "$os": true, "$os_version": true, "$device_type": true,
	"$timezone": true, "$timezone_offset_minutes": true,
}
var emailShape = regexp.MustCompile(`^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$`)

// IdentifyEmail returns whether a real update (including removal) was requested.
// A redaction sentinel means no update, never a profile value.
func IdentifyEmail(e Event) (value *string, update bool, err error) {
	raw, ok := e.Properties["email"]
	if !ok || string(raw) == `"[REDACTED]"` {
		return nil, false, nil
	}
	if e.Type != "identify" || e.Mode != "identified" || e.UserID == "" {
		return nil, false, errors.New("email is only permitted on identified user traits")
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var email string
	if json.Unmarshal(raw, &email) != nil || len(email) > 254 || !emailShape.MatchString(email) || strings.ContainsAny(email, "\x00\r\n\x7f") || strings.TrimSpace(email) != email {
		return nil, false, errors.New("invalid email trait")
	}
	for _, r := range email {
		if unicode.IsSpace(r) || unicode.IsControl(r) {
			return nil, false, errors.New("invalid email trait")
		}
	}
	at := strings.LastIndexByte(email, '@')
	email = email[:at+1] + strings.ToLower(email[at+1:])
	return &email, true, nil
}
func ValidateEmailPolicy(e Event, allowed bool) error {
	_, update, err := IdentifyEmail(e)
	if err != nil {
		return err
	}
	if update && !allowed {
		return errors.New("email_collection_disabled")
	}
	return nil
}
func validateProperties(e Event) bool {
	for k := range e.Properties {
		if reserved[k] {
			return false
		}
	}
	_, _, err := IdentifyEmail(e)
	if err != nil {
		return false
	}
	props := make(map[string]json.RawMessage, len(e.Properties))
	for k, v := range e.Properties {
		if k != "email" {
			props[k] = v
		}
	}
	raw, _ := json.Marshal(props)
	return safeJSON(raw, 0)
}

// RedactEmailProperties also covers legacy nested email values on export.
func RedactEmailProperties(props map[string]json.RawMessage) {
	var visit func(any) any
	visit = func(value any) any {
		switch v := value.(type) {
		case map[string]any:
			for key, item := range v {
				if strings.Contains(strings.ToLower(key), "email") {
					v[key] = "[REDACTED]"
				} else {
					v[key] = visit(item)
				}
			}
		case []any:
			for i, item := range v {
				v[i] = visit(item)
			}
		}
		return value
	}
	for key, raw := range props {
		if strings.Contains(strings.ToLower(key), "email") {
			props[key] = json.RawMessage(`"[REDACTED]"`)
			continue
		}
		var value any
		if json.Unmarshal(raw, &value) == nil {
			props[key], _ = json.Marshal(visit(value))
		}
	}
}
