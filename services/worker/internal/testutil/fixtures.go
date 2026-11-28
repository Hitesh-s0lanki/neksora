// Package testutil supplies SDK-compatible fixtures for worker tests.
package testutil

import (
	"encoding/json"
	"github.com/neksora/neksora/packages/contracts"
	"time"
)

func Envelope() contracts.Envelope {
	now := time.Now().UTC().Truncate(time.Microsecond)
	e := contracts.Event{SchemaVersion: 1, ID: "00000000-0000-4000-8000-000000000003", Timestamp: now, Type: "track", Name: "product_viewed", Mode: "anonymous", Properties: map[string]json.RawMessage{"product_id": json.RawMessage(`"sku-123"`)}, Context: map[string]json.RawMessage{"page": json.RawMessage(`{"url":"https://shop.example/products"}`)}}
	e.Consent.Analytics = true
	return contracts.Envelope{Version: 1, OrganizationID: "00000000-0000-4000-8000-000000000001", ProjectID: "00000000-0000-4000-8000-000000000002", Environment: "test", ReceivedAt: now, SentAt: now, SDK: contracts.SDK{Name: "@neksora/sdk-web", Version: "0.1.0"}, Events: []contracts.Event{e}}
}
