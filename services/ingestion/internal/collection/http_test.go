package collection

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeStore struct {
	project Project
	err     error
	limited bool
}

func (s fakeStore) Resolve(context.Context, string) (Project, error)    { return s.project, s.err }
func (s fakeStore) Reserve(context.Context, Project, int) (bool, error) { return !s.limited, nil }
func (s fakeStore) OriginAllowed(context.Context, string) (bool, error) { return true, nil }
func (s fakeStore) Ready(context.Context) error                         { return s.err }

type fakeBroker struct {
	err      error
	messages []Envelope
}

func (b *fakeBroker) Publish(_ context.Context, e Envelope) error {
	if b.err == nil {
		b.messages = append(b.messages, e)
	}
	return b.err
}
func (b *fakeBroker) Ready(context.Context) error { return b.err }
func validBatch(t *testing.T) Batch {
	t.Helper()
	var b Batch
	raw := `{"project_key":"pk_test","sent_at":"NOW","sdk":{"name":"@neksora/sdk-web","version":"0.1.0"},"events":[{"schema_version":1,"event_id":"00000000-0000-4000-8000-000000000001","timestamp":"NOW","type":"track","name":"product_viewed","mode":"anonymous","consent":{"analytics":true},"properties":{"product_id":"sku-123"},"context":{"page":{"url":"https://shop.example/products"}}}]}`
	raw = strings.ReplaceAll(raw, "NOW", time.Now().UTC().Format(time.RFC3339Nano))
	if err := json.Unmarshal([]byte(raw), &b); err != nil {
		t.Fatal(err)
	}
	return b
}
func TestBatchAcceptance(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*Batch, *fakeStore, *fakeBroker)
		origin string
		status int
	}{
		{"accepted", nil, "https://shop.example", 202},
		{"SDK-redacted property accepted", func(b *Batch, _ *fakeStore, _ *fakeBroker) {
			b.Events[0].Properties["password"] = json.RawMessage(`"[REDACTED]"`)
		}, "https://shop.example", 202},
		{"broker outage", func(_ *Batch, _ *fakeStore, b *fakeBroker) { b.err = errors.New("offline") }, "https://shop.example", 503},
		{"revoked key", func(_ *Batch, s *fakeStore, _ *fakeBroker) { s.err = ErrKey }, "https://shop.example", 401},
		{"project quota", func(_ *Batch, s *fakeStore, _ *fakeBroker) { s.limited = true }, "https://shop.example", 429},
		{"cross project origin", nil, "https://other.example", 403},
		{"missing origin", nil, "", 403},
		{"bad last event rejects whole batch", func(b *Batch, _ *fakeStore, _ *fakeBroker) {
			e := b.Events[0]
			e.ID = "bad"
			b.Events = append(b.Events, e)
		}, "https://shop.example", 400},
		{"consent disabled", func(b *Batch, _ *fakeStore, _ *fakeBroker) { b.Events[0].Consent.Analytics = false }, "https://shop.example", 400},
		{"anonymous identity", func(b *Batch, _ *fakeStore, _ *fakeBroker) { b.Events[0].UserID = "customer" }, "https://shop.example", 400},
		{"identified policy", func(b *Batch, _ *fakeStore, _ *fakeBroker) {
			b.Events[0].Mode = "identified"
			b.Events[0].AnonymousID = "00000000-0000-4000-8000-000000000002"
		}, "https://shop.example", 403},
		{"nested password", func(b *Batch, _ *fakeStore, _ *fakeBroker) {
			b.Events[0].Properties["account"] = json.RawMessage(`{"password":"hidden"}`)
		}, "https://shop.example", 400},
		{"late timestamp", func(b *Batch, _ *fakeStore, _ *fakeBroker) {
			b.Events[0].Timestamp = time.Now().Add(-8 * 24 * time.Hour)
		}, "https://shop.example", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			batch := validBatch(t)
			store := fakeStore{project: Project{ID: "project", OrganizationID: "org", Environment: "test", Origins: []string{"https://shop.example"}, EventsPerMinute: 6000}}
			broker := &fakeBroker{}
			if tc.change != nil {
				tc.change(&batch, &store, broker)
			}
			raw, _ := json.Marshal(batch)
			api := &API{Store: store, Broker: broker, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
			req := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(string(raw)))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Origin", tc.origin)
			res := httptest.NewRecorder()
			api.Handler().ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Fatalf("got %d: %s", res.Code, res.Body.String())
			}
			if tc.status == 202 {
				if len(broker.messages) != 1 || broker.messages[0].OrganizationID != "org" {
					t.Fatal("missing server-resolved scope")
				}
				envelope, _ := json.Marshal(broker.messages[0])
				if strings.Contains(string(envelope), "pk_test") {
					t.Fatal("collection key forwarded to broker")
				}
			} else if len(broker.messages) != 0 {
				t.Fatal("rejected batch published")
			}
			if (tc.status == 503 || tc.status == 429) && res.Header().Get("Retry-After") == "" {
				t.Fatal("missing retry guidance")
			}
		})
	}
}
func TestBodyAndPreflight(t *testing.T) {
	api := &API{Store: fakeStore{}, Broker: &fakeBroker{}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 1024, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
	for _, tc := range []struct {
		body   string
		status int
	}{
		{`{"project_key":"` + strings.Repeat("x", 2000) + `"}`, 413},
		{`{} {}`, 400},
		{`{"unknown":true}`, 400},
	} {
		req := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(tc.body))
		req.Header.Set("Origin", "https://shop.example")
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		api.Handler().ServeHTTP(res, req)
		if res.Code != tc.status {
			t.Fatalf("got %d want %d", res.Code, tc.status)
		}
	}
	req := httptest.NewRequest("OPTIONS", "/v1/batch", nil)
	req.Header.Set("Origin", "https://shop.example")
	req.Header.Set("Access-Control-Request-Method", "POST")
	res := httptest.NewRecorder()
	api.Handler().ServeHTTP(res, req)
	if res.Code != 204 || res.Header().Get("Access-Control-Allow-Origin") != "https://shop.example" {
		t.Fatal("SDK preflight failed")
	}
	api.Slots <- struct{}{}
	res = httptest.NewRecorder()
	api.Handler().ServeHTTP(res, req)
	if res.Code != 503 {
		t.Fatal("overload not rejected")
	}
}

type policyStore struct {
	fakeStore
	policyError error
}

func (s policyStore) Filter(context.Context, Project, []Event) ([]Event, error) {
	return nil, s.policyError
}
func TestSuppressionAndPolicyOutage(t *testing.T) {
	for _, offline := range []bool{false, true} {
		store := policyStore{fakeStore: fakeStore{project: Project{ID: "project", OrganizationID: "org", Environment: "test", Origins: []string{"https://shop.example"}, EventsPerMinute: 6000}}}
		if offline {
			store.policyError = errors.New("policy offline")
		}
		broker := &fakeBroker{}
		api := &API{Store: store, Broker: broker, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
		raw, _ := json.Marshal(validBatch(t))
		request := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(string(raw)))
		request.Header.Set("Origin", "https://shop.example")
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		api.Handler().ServeHTTP(response, request)
		expected := 202
		if offline {
			expected = 503
		}
		if response.Code != expected || len(broker.messages) != 0 {
			t.Fatalf("policy fail closed/suppression failed: %d %s", response.Code, response.Body)
		}
		if !offline && api.Suppressed.Load() != 1 {
			t.Fatal("suppression not measured")
		}
	}
}

func TestProfileEmailProjectPolicy(t *testing.T) {
	for _, allowed := range []bool{false, true} {
		batch := validBatch(t)
		event := &batch.Events[0]
		event.Mode = "identified"
		event.Type = "identify"
		event.UserID = "account"
		event.Properties["email"] = json.RawMessage(`"name@example.com"`)
		store := fakeStore{project: Project{ID: "project", OrganizationID: "org", Environment: "test", Origins: []string{"https://shop.example"}, AllowIdentified: true, AllowEmail: allowed, EventsPerMinute: 6000}}
		broker := &fakeBroker{}
		api := &API{Store: store, Broker: broker, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
		raw, _ := json.Marshal(batch)
		req := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(string(raw)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "https://shop.example")
		res := httptest.NewRecorder()
		api.Handler().ServeHTTP(res, req)
		if allowed {
			if res.Code != 202 || len(broker.messages) != 1 || !broker.messages[0].EmailAllowed {
				t.Fatalf("enabled policy rejected: %d %s", res.Code, res.Body.String())
			}
		} else if res.Code != 403 || len(broker.messages) != 0 {
			t.Fatal("disabled email reached broker")
		}
	}
}
