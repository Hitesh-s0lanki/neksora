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

	"github.com/neksora/neksora/packages/contracts"
)

type serverStore struct {
	fakeStore
	serverErr error
}

func (s serverStore) ResolveServer(context.Context, string) (Project, error) {
	return s.project, s.serverErr
}
func TestServerCollection(t *testing.T) {
	key := "sk_" + strings.Repeat("a", 64)
	for _, tc := range []struct {
		name         string
		change       func(*serverPayload, *serverStore)
		origin, auth string
		status       int
	}{
		{name: "pageless server event", auth: "Bearer " + key, status: 202},
		{name: "transient visitor IP", auth: "Bearer " + key, status: 202, change: func(p *serverPayload, _ *serverStore) { p.Events[0].ClientIP = "8.8.8.8" }},
		{name: "public key rejected", auth: "Bearer pk_public", status: 401},
		{name: "missing auth", status: 401},
		{name: "browser rejected", auth: "Bearer " + key, origin: "https://shop.example", status: 403},
		{name: "expired or revoked key", auth: "Bearer " + key, status: 401, change: func(_ *serverPayload, s *serverStore) { s.serverErr = ErrKey }},
		{name: "auth unavailable", auth: "Bearer " + key, status: 503, change: func(_ *serverPayload, s *serverStore) { s.serverErr = errors.New("offline") }},
		{name: "identified policy", auth: "Bearer " + key, status: 403, change: func(_ *serverPayload, s *serverStore) { s.project.AllowIdentified = false }},
		{name: "invalid client IP", auth: "Bearer " + key, status: 400, change: func(p *serverPayload, _ *serverStore) { p.Events[0].ClientIP = "bad" }},
		{name: "invalid second event rejects all", auth: "Bearer " + key, status: 400, change: func(p *serverPayload, _ *serverStore) {
			bad := p.Events[0]
			bad.ID = "bad"
			p.Events = append(p.Events, bad)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			event := validBatch(t).Events[0]
			event.Mode = "identified"
			event.UserID = "customer-1"
			event.Context = map[string]json.RawMessage{}
			payload := serverPayload{SentAt: time.Now().UTC(), SDK: contracts.SDK{Name: "@neksora/sdk-node", Version: "0.1.0"}, Events: []serverEvent{{Event: event}}}
			store := serverStore{fakeStore: fakeStore{project: Project{ID: "project", OrganizationID: "org", Environment: "test", AllowIdentified: true, EventsPerMinute: 6000}}}
			if tc.change != nil {
				tc.change(&payload, &store)
			}
			broker := &fakeBroker{}
			api := &API{Store: store, Broker: broker, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
			raw, _ := json.Marshal(payload)
			request := httptest.NewRequest("POST", "/v1/server/batch", strings.NewReader(string(raw)))
			request.Header.Set("Authorization", tc.auth)
			request.Header.Set("Content-Type", "application/json")
			if tc.origin != "" {
				request.Header.Set("Origin", tc.origin)
			}
			response := httptest.NewRecorder()
			api.Handler().ServeHTTP(response, request)
			if response.Code != tc.status {
				t.Fatalf("got %d want %d: %s", response.Code, tc.status, response.Body)
			}
			if tc.status == 202 {
				if len(broker.messages) != 1 || broker.messages[0].Source != "server" || broker.messages[0].ProjectID != "project" {
					t.Fatal("server scope/provenance missing")
				}
				forwarded, _ := json.Marshal(broker.messages[0])
				if strings.Contains(string(forwarded), key) || strings.Contains(string(forwarded), "8.8.8.8") || strings.Contains(string(forwarded), "client_ip") {
					t.Fatal("credentials or raw client IP forwarded")
				}
				if tc.name == "pageless server event" && !strings.Contains(string(forwarded), "not_provided") {
					t.Fatal("server IP inferred as visitor location")
				}
			} else if len(broker.messages) != 0 {
				t.Fatal("rejected data published")
			}
			if response.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("server endpoint exposed browser CORS")
			}
		})
	}
}
func TestServerCannotChooseScopeOrUnknownFields(t *testing.T) {
	key := "sk_" + strings.Repeat("a", 64)
	for _, extra := range []string{`"project_key":"pk_bad",`, `"project_id":"another",`, `"organization_id":"another",`} {
		api := &API{Store: serverStore{fakeStore: fakeStore{project: Project{}}}, Broker: &fakeBroker{}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
		request := httptest.NewRequest("POST", "/v1/server/batch", strings.NewReader(`{`+extra+`"events":[]}`))
		request.Header.Set("Authorization", "Bearer "+key)
		request.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		api.Handler().ServeHTTP(response, request)
		if response.Code != 400 {
			t.Fatalf("client supplied scope accepted: %d", response.Code)
		}
	}
}
