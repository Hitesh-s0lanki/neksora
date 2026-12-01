package processing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
)

type Message interface {
	Data() []byte
	Metadata() (*jetstream.MsgMetadata, error)
	DoubleAck(context.Context) error
	NakWithDelay(time.Duration) error
}
type Writer interface {
	Write(context.Context, contracts.Envelope) error
}
type DeadLetter struct {
	Data     []byte
	Stream   string
	Sequence uint64
	Attempts uint64
	Reason   string
}
type DeadLetters interface {
	PublishDeadLetter(context.Context, DeadLetter) error
}
type Processor struct {
	Writer                 Writer
	DLQ                    DeadLetters
	Log                    *slog.Logger
	MaxAttempts, MaxEvents int
	RetryDelay             time.Duration
}

func Decode(raw []byte, maxEvents int, now time.Time) (contracts.Envelope, error) {
	var e contracts.Envelope
	if len(raw) > 1048576 {
		return e, errors.New("envelope_too_large")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&e); err != nil {
		return e, errors.New("invalid_envelope_json")
	}
	var extra any
	if decoder.Decode(&extra) != io.EOF {
		return e, errors.New("invalid_envelope_json")
	}
	if e.Version != 1 {
		return e, errors.New("unsupported_envelope_version")
	}
	if _, err := uuid.Parse(e.OrganizationID); err != nil {
		return e, errors.New("invalid_organization_scope")
	}
	if _, err := uuid.Parse(e.ProjectID); err != nil {
		return e, errors.New("invalid_project_scope")
	}
	if e.Environment != "test" && e.Environment != "production" {
		return e, errors.New("invalid_environment")
	}
	if e.ReceivedAt.IsZero() || e.ReceivedAt.Before(time.Unix(0, 0)) || e.ReceivedAt.After(now.Add(5*time.Minute)) {
		return e, errors.New("invalid_received_at")
	}
	// Validate against original acceptance time so backlog/replay does not expire
	// solely because processing happens days after acceptance.
	batch := contracts.Batch{ProjectKey: "pk_worker", SentAt: e.SentAt, SDK: e.SDK, Events: e.Events}
	var validation error
	switch e.Source {
	case "", "browser":
		validation = batch.Validate(e.ReceivedAt, maxEvents)
	case "server":
		validation = batch.ValidateServer(e.ReceivedAt, maxEvents)
	default:
		return e, errors.New("invalid_collection_source")
	}
	if validation != nil {
		return e, errors.New("invalid_event_contract")
	}
	for _, event := range batch.Events {
		if contracts.ValidateEmailPolicy(event, e.EmailAllowed) != nil {
			return e, errors.New("invalid_email_policy")
		}
	}
	e.Events = batch.Events
	return e, nil
}
func (p *Processor) Handle(ctx context.Context, msg Message) error {
	metadata, err := msg.Metadata()
	if err != nil {
		return errors.New("message_metadata_unavailable")
	}
	envelope, decodeErr := Decode(msg.Data(), p.MaxEvents, time.Now().UTC())
	reason := ""
	if decodeErr != nil {
		reason = decodeErr.Error()
	} else if err = p.Writer.Write(ctx, envelope); err != nil {
		if metadata.NumDelivered < uint64(p.MaxAttempts) {
			p.Log.Warn("event batch scheduled for retry", "attempt", metadata.NumDelivered)
			if msg.NakWithDelay(p.RetryDelay) != nil {
				return errors.New("retry_schedule_failed")
			}
			return nil
		}
		reason = "storage_write_failed"
	}
	// A write may exhaust the processing deadline. Reserve a fresh, bounded
	// finalization window for durable dead-letter publication and source ack.
	// Consumer AckWait validation reserves at least ten seconds beyond writes.
	finalize, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if reason != "" {
		if err = p.DLQ.PublishDeadLetter(finalize, DeadLetter{Data: msg.Data(), Stream: metadata.Stream, Sequence: metadata.Sequence.Stream, Attempts: metadata.NumDelivered, Reason: reason}); err != nil {
			// Unlimited broker delivery allows DLQ outages to recover without losing
			// messages at a fixed MaxDeliver ceiling.
			_ = msg.NakWithDelay(p.RetryDelay)
			return errors.New("dead_letter_publish_failed")
		}
		p.Log.Warn("event batch moved to dead letters", "reason", reason, "attempt", metadata.NumDelivered)
	}
	// The source stays unacknowledged unless the database or DLQ has accepted it.
	if err = msg.DoubleAck(finalize); err != nil {
		return errors.New("source_acknowledgment_failed")
	}
	if reason == "" {
		p.Log.Info("event batch stored", "project_id", envelope.ProjectID, "events", len(envelope.Events))
	}
	return nil
}
