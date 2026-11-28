package broker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/services/ingestion/internal/collection"
	"github.com/neksora/neksora/services/ingestion/internal/config"
)

type NATS struct {
	Conn            *nats.Conn
	JS              jetstream.JetStream
	Stream, Subject string
}

func Open(c config.Config) (*NATS, error) {
	opts := []nats.Option{nats.Name("neksora-ingestion"), nats.Timeout(5 * time.Second), nats.MaxReconnects(-1)}
	if c.NATSCredentials != "" {
		opts = append(opts, nats.UserCredentials(c.NATSCredentials))
	}
	nc, err := nats.Connect(c.NATSURL, opts...)
	if err != nil {
		return nil, errors.New("cannot connect to NATS; check broker configuration")
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, errors.New("cannot initialize JetStream")
	}
	return &NATS{nc, js, c.Stream, c.Subject}, nil
}

// Provision is an explicit admin operation, never an automatic startup mutation.
func (n *NATS) Provision(ctx context.Context, c config.Config) error {
	_, err := n.JS.CreateStream(ctx, jetstream.StreamConfig{
		Name: n.Stream, Subjects: []string{n.Subject}, Storage: jetstream.FileStorage,
		Retention: jetstream.LimitsPolicy, Discard: jetstream.DiscardNew,
		MaxBytes: c.MaxStreamBytes, MaxMsgSize: 1048576, Replicas: c.Replicas,
		Duplicates: 10 * time.Minute,
	})
	return err
}
func (n *NATS) Publish(ctx context.Context, e collection.Envelope) error {
	data, err := json.Marshal(e)
	if err != nil {
		return err
	}
	// Stable across SDK retries whose sent_at or batch order changes. This is only
	// short-term batch deduplication; workers MUST deduplicate project + event_id.
	ids := make([]string, len(e.Events))
	for i, v := range e.Events {
		ids[i] = v.ID
	}
	sort.Strings(ids)
	hash := sha256.Sum256([]byte(e.ProjectID + ":" + strings.Join(ids, ",")))
	_, err = n.JS.Publish(ctx, n.Subject, data, jetstream.WithMsgID(hex.EncodeToString(hash[:])), jetstream.WithExpectStream(n.Stream))
	return err
}
func (n *NATS) Ready(ctx context.Context) error {
	if !n.Conn.IsConnected() {
		return errors.New("broker disconnected")
	}
	s, err := n.JS.Stream(ctx, n.Stream)
	if err != nil {
		return err
	}
	info, err := s.Info(ctx)
	if err != nil {
		return err
	}
	if info.Config.Storage != jetstream.FileStorage || info.Config.Discard != jetstream.DiscardNew || info.Config.MaxAge != 0 || info.Config.MaxMsgs > 0 || info.Config.MaxMsgsPerSubject > 0 {
		return errors.New("stream must retain file-backed messages without age/count eviction and reject new writes when full")
	}
	found := false
	for _, subject := range info.Config.Subjects {
		if subject == n.Subject {
			found = true
		}
	}
	if !found {
		return errors.New("stream does not include configured subject")
	}
	return nil
}
