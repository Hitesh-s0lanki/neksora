package queue

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/processing"
)

// Cleanup only removes the contiguous acknowledged prefix. A single unacked
// message protects itself and everything after it, including out-of-order acks.
func (n *NATS) Cleanup(ctx context.Context) (uint64, error) {
	stream, err := n.JS.Stream(ctx, n.Config.Stream)
	if err != nil {
		return 0, err
	}
	state, err := stream.Info(ctx)
	if err != nil {
		return 0, err
	}
	if len(state.Config.Subjects) != 1 || state.Config.Subjects[0] != n.Config.Subject || state.Config.Mirror != nil || len(state.Config.Sources) != 0 {
		return 0, errors.New("cleanup requires a dedicated single-subject source stream")
	}
	names := stream.ConsumerNames(ctx)
	count := 0
	for name := range names.Name() {
		if name != n.Config.Consumer {
			return 0, errors.New("cleanup requires the configured sole durable consumer")
		}
		count++
	}
	if err = names.Err(); err != nil {
		return 0, err
	}
	if count != 1 {
		return 0, errors.New("cleanup requires an existing durable consumer")
	}
	consumer, err := stream.Consumer(ctx, n.Config.Consumer)
	if err != nil {
		return 0, err
	}
	info, err := consumer.Info(ctx)
	if err != nil {
		return 0, err
	}
	if info.Config.AckPolicy != jetstream.AckExplicitPolicy || info.Config.FilterSubject != n.Config.Subject || info.Config.Durable != n.Config.Consumer || info.Config.DeliverPolicy != jetstream.DeliverAllPolicy || info.Config.MaxDeliver != -1 || info.Config.InactiveThreshold != 0 {
		return 0, errors.New("unsafe cleanup consumer")
	}
	floor := info.AckFloor.Stream
	if floor == 0 {
		return 0, nil
	}
	if err = stream.Purge(ctx, jetstream.WithPurgeSequence(floor+1)); err != nil {
		return 0, err
	}
	return floor, nil
}

type LetterInfo struct {
	Sequence       uint64    `json:"sequence"`
	CreatedAt      time.Time `json:"created_at"`
	Bytes          int       `json:"bytes"`
	Reason         string    `json:"reason"`
	Source         string    `json:"source"`
	SourceSequence string    `json:"source_sequence"`
}

func (n *NATS) Inspect(ctx context.Context, limit int) ([]LetterInfo, error) {
	if limit < 1 || limit > 1000 {
		return nil, errors.New("limit must be between 1 and 1000")
	}
	letters := []LetterInfo{}
	err := n.scan(ctx, n.Config.DLQStream, n.Config.DLQSubject, func(msg *jetstream.RawStreamMsg) error {
		if len(letters) >= limit {
			return errStopScan
		}
		letters = append(letters, LetterInfo{msg.Sequence, msg.Time, len(msg.Data), msg.Header.Get("Neksora-Failure-Reason"), msg.Header.Get("Neksora-Source-Stream"), msg.Header.Get("Neksora-Source-Sequence")})
		return nil
	})
	return letters, err
}

var errStopScan = errors.New("scan complete")

func (n *NATS) scan(ctx context.Context, name, subject string, visit func(*jetstream.RawStreamMsg) error) error {
	stream, err := n.JS.Stream(ctx, name)
	if err != nil {
		return err
	}
	info, err := stream.Info(ctx)
	if err != nil {
		return err
	}
	for seq := info.State.FirstSeq; seq > 0 && seq <= info.State.LastSeq; {
		msg, err := stream.GetMsg(ctx, seq, jetstream.WithGetMsgSubject(subject))
		if errors.Is(err, jetstream.ErrMsgNotFound) {
			break
		}
		if err != nil {
			return err
		}
		if msg.Sequence > info.State.LastSeq {
			break
		}
		if err = visit(msg); errors.Is(err, errStopScan) {
			break
		} else if err != nil {
			return err
		}
		seq = msg.Sequence + 1
	}
	return nil
}
func (n *NATS) Replay(ctx context.Context, sequence uint64, guard func(context.Context, contracts.Envelope, func(contracts.Envelope) error) error) error {
	stream, err := n.JS.Stream(ctx, n.Config.DLQStream)
	if err != nil {
		return err
	}
	letter, err := stream.GetMsg(ctx, sequence)
	if err != nil {
		return err
	}
	envelope, err := processing.Decode(letter.Data, n.Config.MaxEvents, time.Now())
	if err != nil {
		return errors.New("dead letter fails the current contract; repair outside the replay tool")
	}
	publish := func(e contracts.Envelope) error {
		if len(e.Events) == 0 {
			return nil
		}
		raw, err := json.Marshal(e)
		if err != nil {
			return err
		}
		hash := sha256.Sum256(append([]byte(letter.Time.String()), raw...))
		_, err = n.JS.Publish(ctx, n.Config.Subject, raw, jetstream.WithMsgID("replay:"+hex.EncodeToString(hash[:])), jetstream.WithExpectStream(n.Config.Stream))
		return err
	}
	if guard == nil {
		return errors.New("replay requires a lifecycle policy guard")
	}
	if err = guard(ctx, envelope, publish); err != nil {
		return err
	}
	err = stream.SecureDeleteMsg(ctx, sequence)
	if errors.Is(err, jetstream.ErrMsgNotFound) {
		return nil
	}
	return err
}

// Redact preserves unrelated events in mixed batches. Replacement is durable
// before the original is erased; event IDs make any concurrent delivery harmless.
func (n *NATS) Redact(ctx context.Context, org, project, environment string, blocked map[string]bool) error {
	for _, entry := range []struct{ name, subject string }{{n.Config.Stream, n.Config.Subject}, {n.Config.DLQStream, n.Config.DLQSubject}} {
		stream, err := n.JS.Stream(ctx, entry.name)
		if err != nil {
			return err
		}
		err = n.scan(ctx, entry.name, entry.subject, func(msg *jetstream.RawStreamMsg) error {
			var e contracts.Envelope
			if json.Unmarshal(msg.Data, &e) != nil || e.OrganizationID != org || e.ProjectID != project || e.Environment != environment {
				return nil
			}
			kept := make([]contracts.Event, 0, len(e.Events))
			for _, event := range e.Events {
				if !contracts.Suppressed(event, blocked) {
					kept = append(kept, event)
				}
			}
			if len(kept) == len(e.Events) {
				return nil
			}
			if len(kept) > 0 {
				e.Events = kept
				raw, err := json.Marshal(e)
				if err != nil {
					return err
				}
				replacement := nats.NewMsg(entry.subject)
				replacement.Data = raw
				replacement.Header = make(nats.Header)
				for k, v := range msg.Header {
					replacement.Header[k] = append([]string(nil), v...)
				}
				hash := sha256.Sum256(append([]byte(msg.Time.String()), raw...))
				replacement.Header.Set(nats.MsgIdHdr, "redact:"+hex.EncodeToString(hash[:]))
				if _, err = n.JS.PublishMsg(ctx, replacement, jetstream.WithExpectStream(entry.name)); err != nil {
					return err
				}
			}
			if err := stream.SecureDeleteMsg(ctx, msg.Sequence); err != nil && !errors.Is(err, jetstream.ErrMsgNotFound) {
				return err
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func (n *NATS) Aliases(ctx context.Context, org, project, environment, user string) ([]string, error) {
	aliases := map[string]bool{}
	for _, entry := range []struct{ name, subject string }{{n.Config.Stream, n.Config.Subject}, {n.Config.DLQStream, n.Config.DLQSubject}} {
		err := n.scan(ctx, entry.name, entry.subject, func(msg *jetstream.RawStreamMsg) error {
			var e contracts.Envelope
			if json.Unmarshal(msg.Data, &e) != nil || e.OrganizationID != org || e.ProjectID != project || e.Environment != environment {
				return nil
			}
			for _, event := range e.Events {
				if event.UserID == user && event.AnonymousID != "" {
					aliases[event.AnonymousID] = true
				}
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	ids := []string{}
	for id := range aliases {
		ids = append(ids, id)
	}
	return ids, nil
}

type StreamStatus struct {
	Messages uint64    `json:"messages"`
	Bytes    uint64    `json:"bytes"`
	MaxBytes int64     `json:"max_bytes"`
	Oldest   time.Time `json:"oldest"`
}
type Status struct {
	Source              StreamStatus `json:"source"`
	DeadLetters         StreamStatus `json:"dead_letters"`
	Pending             uint64       `json:"pending"`
	InFlight            int          `json:"in_flight"`
	AcknowledgedThrough uint64       `json:"acknowledged_through"`
}

func (n *NATS) Status(ctx context.Context) (Status, error) {
	result := Status{}
	for _, entry := range []struct {
		name   string
		target *StreamStatus
	}{{n.Config.Stream, &result.Source}, {n.Config.DLQStream, &result.DeadLetters}} {
		stream, err := n.JS.Stream(ctx, entry.name)
		if err != nil {
			return result, err
		}
		info, err := stream.Info(ctx)
		if err != nil {
			return result, err
		}
		*entry.target = StreamStatus{info.State.Msgs, info.State.Bytes, info.Config.MaxBytes, info.State.FirstTime}
	}
	consumer, err := n.JS.Consumer(ctx, n.Config.Stream, n.Config.Consumer)
	if err != nil {
		return result, err
	}
	info, err := consumer.Info(ctx)
	if err != nil {
		return result, err
	}
	result.Pending = info.NumPending
	result.InFlight = info.NumAckPending
	result.AcknowledgedThrough = info.AckFloor.Stream
	return result, nil
}
