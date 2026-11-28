package contracts

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func fixture(now time.Time) Batch {
	e := Event{SchemaVersion: 1, ID: "aaaaaaaa-0000-4000-8000-000000000001", Timestamp: now, Type: "track", Name: "product_viewed", Mode: "anonymous", Properties: map[string]json.RawMessage{}, Context: map[string]json.RawMessage{"page": json.RawMessage(`{"url":"https://shop.example"}`)}}
	e.Consent.Analytics = true
	return Batch{ProjectKey: "pk_test", SentAt: now, SDK: SDK{Name: "@neksora/sdk-web", Version: "0.1.0"}, Events: []Event{e}}
}

func TestRedactedSDKProperties(t *testing.T) {
	now := time.Date(2026, 11, 28, 0, 0, 0, 0, time.UTC)
	for _, key := range []string{"password", "access_token", "Authorization", "cookie", "card_number"} {
		for _, value := range []string{`"[REDACTED]"`, `"private-value"`, `"[redacted]"`, `null`, `{"value":"[REDACTED]"}`} {
			t.Run(key+"="+value, func(t *testing.T) {
				b := fixture(now)
				b.Events[0].Properties["nested"] = json.RawMessage(`[{"` + key + `":` + value + `}]`)
				err := b.Validate(now, 100)
				if (err == nil) != (value == `"[REDACTED]"`) {
					t.Fatalf("redaction validation mismatch: %v", err)
				}
			})
		}
	}
	// Captured from the actual TypeScript SDK after its privacy sanitizer.
	raw, err := os.ReadFile("testdata/sdk-redacted-batch.json")
	if err != nil {
		t.Fatal(err)
	}
	var batch Batch
	if err = json.Unmarshal(raw, &batch); err != nil {
		t.Fatal(err)
	}
	if err = batch.Validate(batch.SentAt, 100); err != nil {
		t.Fatalf("SDK-generated redacted batch rejected: %v", err)
	}
}
func TestValidationBoundaries(t *testing.T) {
	now := time.Date(2026, 11, 28, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name   string
		change func(*Batch)
		valid  bool
	}{
		{"valid", nil, true},
		{"oldest accepted timestamp", func(b *Batch) { b.Events[0].Timestamp = now.Add(-7 * 24 * time.Hour) }, true},
		{"too old", func(b *Batch) { b.Events[0].Timestamp = now.Add(-7*24*time.Hour - time.Nanosecond) }, false},
		{"maximum future timestamp", func(b *Batch) { b.Events[0].Timestamp = now.Add(5 * time.Minute) }, true},
		{"too far ahead", func(b *Batch) { b.Events[0].Timestamp = now.Add(5*time.Minute + time.Nanosecond) }, false},
		{"empty batch", func(b *Batch) { b.Events = nil }, false},
		{"too many events", func(b *Batch) { b.Events = append(b.Events, b.Events[0]) }, false},
		{"case-insensitive duplicate UUID", func(b *Batch) { e := b.Events[0]; e.ID = strings.ToUpper(e.ID); b.Events = append(b.Events, e) }, false},
		{"anonymous identify operation", func(b *Batch) { b.Events[0].Type = "identify" }, false},
		{"identified event", func(b *Batch) { b.Events[0].Mode = "identified"; b.Events[0].UserID = "user-1" }, true},
		{"missing properties", func(b *Batch) { b.Events[0].Properties = nil }, false},
		{"oversized value", func(b *Batch) {
			b.Events[0].Properties["value"] = json.RawMessage(`"` + strings.Repeat("x", 16384) + `"`)
		}, false},
		{"sensitive array field", func(b *Batch) { b.Events[0].Properties["items"] = json.RawMessage(`[{"access_token":"secret"}]`) }, false},
		{"URL credentials", func(b *Batch) {
			b.Events[0].Context["page"] = json.RawMessage(`{"url":"https://user:secret@shop.example"}`)
		}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := fixture(now)
			if tc.change != nil {
				tc.change(&b)
			}
			max := 100
			if tc.name == "too many events" {
				max = 1
			}
			err := b.Validate(now, max)
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%v err=%v", tc.valid, err)
			}
		})
	}
}
