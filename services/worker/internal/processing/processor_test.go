package processing

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"reflect"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

type testMessage struct {
	data    []byte
	attempt uint64
	calls   *[]string
	ackErr  error
	metaErr error
}

func (m testMessage) Data() []byte { return m.data }
func (m testMessage) Metadata() (*jetstream.MsgMetadata, error) {
	return &jetstream.MsgMetadata{NumDelivered: m.attempt, Stream: "EVENTS", Sequence: jetstream.SequencePair{Stream: 7}}, m.metaErr
}
func (m testMessage) DoubleAck(context.Context) error {
	*m.calls = append(*m.calls, "ack")
	return m.ackErr
}
func (m testMessage) NakWithDelay(time.Duration) error {
	*m.calls = append(*m.calls, "retry")
	return nil
}

type testWriter struct {
	calls *[]string
	err   error
}

type writeFunc func(context.Context, contracts.Envelope) error

func (f writeFunc) Write(ctx context.Context, e contracts.Envelope) error { return f(ctx, e) }

type letterFunc func(context.Context, DeadLetter) error

func (f letterFunc) PublishDeadLetter(ctx context.Context, d DeadLetter) error { return f(ctx, d) }

type finalizationMessage struct {
	testMessage
	check func(context.Context) error
}

func (m finalizationMessage) DoubleAck(ctx context.Context) error {
	if err := m.check(ctx); err != nil {
		return err
	}
	return m.testMessage.DoubleAck(ctx)
}
func TestFinalizationSurvivesExhaustedWriteDeadline(t *testing.T) {
	for _, tc := range []struct {
		name                     string
		writeSucceeded, dlqFails bool
		want                     []string
	}{
		{name: "timed-out final write reaches dead letters", want: []string{"write", "dlq", "ack"}},
		{name: "dead-letter failure after write timeout remains retryable", dlqFails: true, want: []string{"write", "dlq", "retry"}},
		{name: "completed write can acknowledge after caller cancellation", writeSucceeded: true, want: []string{"write", "ack"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, _ := json.Marshal(testutil.Envelope())
			calls := []string{}
			ctx, cancel := context.WithTimeout(context.Background(), time.Millisecond)
			defer cancel()
			check := func(ctx context.Context) error {
				if ctx.Err() != nil {
					t.Error("finalization received an expired context")
					return ctx.Err()
				}
				deadline, ok := ctx.Deadline()
				if !ok || time.Until(deadline) <= 0 || time.Until(deadline) > 5*time.Second {
					t.Error("finalization must have a fresh bounded deadline")
				}
				return nil
			}
			p := Processor{Writer: writeFunc(func(ctx context.Context, _ contracts.Envelope) error {
				calls = append(calls, "write")
				<-ctx.Done()
				if tc.writeSucceeded {
					return nil
				}
				return ctx.Err()
			}), DLQ: letterFunc(func(ctx context.Context, _ DeadLetter) error {
				calls = append(calls, "dlq")
				if err := check(ctx); err != nil {
					return err
				}
				if tc.dlqFails {
					return errors.New("unavailable")
				}
				return nil
			}), Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxAttempts: 5, MaxEvents: 100, RetryDelay: time.Second}
			msg := finalizationMessage{testMessage: testMessage{data: raw, attempt: 5, calls: &calls}, check: check}
			err := p.Handle(ctx, msg)
			if (err != nil) != tc.dlqFails {
				t.Fatalf("unexpected error: %v", err)
			}
			if !reflect.DeepEqual(calls, tc.want) {
				t.Fatalf("operations %v want %v", calls, tc.want)
			}
		})
	}
}

func (w testWriter) Write(context.Context, contracts.Envelope) error {
	*w.calls = append(*w.calls, "write")
	return w.err
}

type testDLQ struct {
	calls   *[]string
	err     error
	letters *[]DeadLetter
}

func (d testDLQ) PublishDeadLetter(_ context.Context, l DeadLetter) error {
	*d.calls = append(*d.calls, "dlq")
	*d.letters = append(*d.letters, l)
	return d.err
}
func TestAcknowledgmentAndFailureOrdering(t *testing.T) {
	raw, _ := json.Marshal(testutil.Envelope())
	for _, tc := range []struct {
		name                     string
		attempt                  uint64
		badJSON                  bool
		writeErr, dlqErr, ackErr error
		want                     []string
		wantErr                  bool
	}{
		{name: "database before acknowledgment", attempt: 1, want: []string{"write", "ack"}},
		{name: "transient write retries without acknowledgment", attempt: 1, writeErr: errors.New("offline"), want: []string{"write", "retry"}},
		{name: "final write failure persists dead letter before acknowledgment", attempt: 5, writeErr: errors.New("offline"), want: []string{"write", "dlq", "ack"}},
		{name: "malformed message goes directly to dead letters", attempt: 1, badJSON: true, want: []string{"dlq", "ack"}},
		{name: "dead letter outage keeps original retryable", attempt: 5, writeErr: errors.New("offline"), dlqErr: errors.New("offline"), want: []string{"write", "dlq", "retry"}, wantErr: true},
		{name: "ack failure after successful write stays retryable", attempt: 1, ackErr: errors.New("lost acknowledgment"), want: []string{"write", "ack"}, wantErr: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := []string{}
			letters := []DeadLetter{}
			data := raw
			if tc.badJSON {
				data = []byte(`{"broken"`)
			}
			p := Processor{Writer: testWriter{&calls, tc.writeErr}, DLQ: testDLQ{&calls, tc.dlqErr, &letters}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), MaxAttempts: 5, MaxEvents: 100, RetryDelay: time.Second}
			err := p.Handle(context.Background(), testMessage{data: data, attempt: tc.attempt, calls: &calls, ackErr: tc.ackErr})
			if (err != nil) != tc.wantErr {
				t.Fatalf("unexpected error state: %v", err)
			}
			if !reflect.DeepEqual(calls, tc.want) {
				t.Fatalf("operations %v want %v", calls, tc.want)
			}
			if len(letters) > 0 && (letters[0].Sequence != 7 || string(letters[0].Data) != string(data)) {
				t.Fatal("original dead-letter data or source metadata lost")
			}
		})
	}
}
func TestEnvelopeValidation(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*contracts.Envelope)
		valid  bool
	}{
		{"valid", nil, true},
		{"backlog is validated at receipt", func(e *contracts.Envelope) {
			e.ReceivedAt = e.ReceivedAt.Add(-30 * 24 * time.Hour)
			e.SentAt = e.ReceivedAt
			e.Events[0].Timestamp = e.ReceivedAt
		}, true},
		{"unknown version", func(e *contracts.Envelope) { e.Version = 2 }, false},
		{"invalid project scope", func(e *contracts.Envelope) { e.ProjectID = "bad" }, false},
		{"invalid organization scope", func(e *contracts.Envelope) { e.OrganizationID = "bad" }, false},
		{"missing environment", func(e *contracts.Envelope) { e.Environment = "" }, false},
		{"future receipt", func(e *contracts.Envelope) { e.ReceivedAt = e.ReceivedAt.Add(time.Hour) }, false},
		{"invalid event", func(e *contracts.Envelope) { e.Events[0].Consent.Analytics = false }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := testutil.Envelope()
			if tc.change != nil {
				tc.change(&e)
			}
			raw, _ := json.Marshal(e)
			_, err := Decode(raw, 100, time.Now())
			if (err == nil) != tc.valid {
				t.Fatalf("valid=%v err=%v", tc.valid, err)
			}
		})
	}
	raw, _ := json.Marshal(testutil.Envelope())
	raw = append(raw, []byte(` {}`)...)
	if _, err := Decode(raw, 100, time.Now()); err == nil {
		t.Fatal("trailing JSON accepted")
	}
}

func TestServerProvenance(t *testing.T) {
	envelope := testutil.Envelope()
	envelope.Source = "server"
	envelope.Events[0].Context = map[string]json.RawMessage{"source": json.RawMessage(`"server"`)}
	raw, _ := json.Marshal(envelope)
	if _, err := Decode(raw, 100, time.Now()); err != nil {
		t.Fatal("server event rejected", err)
	}
	envelope.Source = ""
	raw, _ = json.Marshal(envelope)
	if _, err := Decode(raw, 100, time.Now()); err == nil {
		t.Fatal("untrusted envelope claimed server provenance")
	}
}

func TestDecodeRequiresTrustedEmailPermission(t *testing.T) {
	envelope := testutil.Envelope()
	event := &envelope.Events[0]
	event.Mode = "identified"
	event.Type = "identify"
	event.UserID = "account"
	event.Properties["email"] = json.RawMessage(`"name@example.com"`)
	raw, _ := json.Marshal(envelope)
	if _, err := Decode(raw, 100, time.Now()); err == nil {
		t.Fatal("email accepted without trusted policy")
	}
	envelope.EmailAllowed = true
	raw, _ = json.Marshal(envelope)
	if _, err := Decode(raw, 100, time.Now()); err != nil {
		t.Fatal(err)
	}
}
