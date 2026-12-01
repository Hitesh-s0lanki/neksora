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

type outcomeStore struct {
	fakeStore
	ids             []string
	accepted        bool
	code            string
	calls           int
	diagnosticError error
}

func (s *outcomeStore) RecordOutcome(_ context.Context, _ Project, ids []string, accepted bool, code string) error {
	s.ids, s.accepted, s.code = ids, accepted, code
	s.calls++
	return s.diagnosticError
}
func TestScopedCollectionDiagnosticsDoNotChangeAcknowledgements(t *testing.T) {
	for _, fail := range []bool{false, true} {
		for _, offline := range []bool{false, true} {
			batch := validBatch(t)
			store := &outcomeStore{fakeStore: fakeStore{project: Project{ID: "project", OrganizationID: "org", Environment: "test", Origins: []string{"https://shop.example"}, EventsPerMinute: 6000}}}
			if offline {
				store.diagnosticError = errors.New("telemetry unavailable")
			}
			broker := &fakeBroker{}
			if fail {
				broker.err = errors.New("broker unavailable")
			}
			api := &API{Store: store, Broker: broker, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
			raw, _ := json.Marshal(batch)
			req := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(string(raw)))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Origin", "https://shop.example")
			response := httptest.NewRecorder()
			api.Handler().ServeHTTP(response, req)
			expected := 202
			if fail {
				expected = 503
			}
			if response.Code != expected || store.calls != 1 {
				t.Fatal("diagnostics changed delivery result")
			}
			if fail {
				if store.accepted || len(store.ids) != 0 || store.code != "broker_unavailable" {
					t.Fatal("failed publish recorded as accepted")
				}
			} else if !store.accepted || len(store.ids) != 1 || store.ids[0] != batch.Events[0].ID {
				t.Fatal("broker acknowledgement not recorded")
			}
		}
	}
}

func TestUnresolvedProjectsNeverCreateDiagnosticRecords(t *testing.T) {
	batch := validBatch(t)
	store := &outcomeStore{fakeStore: fakeStore{err: ErrKey}}
	api := &API{Store: store, Broker: &fakeBroker{}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxBody: 524288, MaxEvents: 100, Timeout: time.Second, Slots: make(chan struct{}, 1)}
	raw, _ := json.Marshal(batch)
	req := httptest.NewRequest("POST", "/v1/batch", strings.NewReader(string(raw)))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://shop.example")
	response := httptest.NewRecorder()
	api.Handler().ServeHTTP(response, req)
	if response.Code != 401 || store.calls != 0 {
		t.Fatal("unresolved request created project diagnostics")
	}
}
