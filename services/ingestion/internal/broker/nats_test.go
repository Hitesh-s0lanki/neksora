package broker

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/services/ingestion/internal/collection"
	"github.com/neksora/neksora/services/ingestion/internal/config"
)

func TestDurablePublishAndRestart(t *testing.T) {
	dir := t.TempDir()
	start := func() *server.Server {
		s, err := server.NewServer(&server.Options{Host: "127.0.0.1", Port: -1, JetStream: true, StoreDir: dir, NoLog: true, NoSigs: true})
		if err != nil {
			t.Fatal(err)
		}
		go s.Start()
		if !s.ReadyForConnections(5 * time.Second) {
			t.Fatal("test broker did not start")
		}
		return s
	}
	s := start()
	defer func() { s.Shutdown(); s.WaitForShutdown() }()
	c := config.Config{NATSURL: s.ClientURL(), Stream: "TEST_EVENTS", Subject: "test.events", Replicas: 1, MaxStreamBytes: 1048576}
	n, err := Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { n.Conn.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err = n.Provision(ctx, c); err != nil {
		t.Fatal(err)
	}
	if err = n.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	envelope := collection.Envelope{Version: 1, OrganizationID: "org", ProjectID: "project", Environment: "test", ReceivedAt: time.Now().UTC(), Events: []collection.Event{{ID: "a"}, {ID: "b"}}}
	if err = n.Publish(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	// A lost HTTP response can lead to an SDK retry with a fresh sent_at/order.
	envelope.SentAt = time.Now().UTC()
	envelope.Events[0], envelope.Events[1] = envelope.Events[1], envelope.Events[0]
	if err = n.Publish(ctx, envelope); err != nil {
		t.Fatal(err)
	}
	stream, err := n.JS.Stream(ctx, c.Stream)
	if err != nil {
		t.Fatal(err)
	}
	info, err := stream.Info(ctx)
	if err != nil || info.State.Msgs != 1 {
		t.Fatal("retry was not deduplicated")
	}
	n.Conn.Close()
	s.Shutdown()
	s.WaitForShutdown()
	s = start()
	c.NATSURL = s.ClientURL()
	n, err = Open(c)
	if err != nil {
		t.Fatal(err)
	}
	stream, err = n.JS.Stream(ctx, c.Stream)
	if err != nil {
		t.Fatal(err)
	}
	msg, err := stream.GetMsg(ctx, 1)
	if err != nil {
		t.Fatal("acknowledged message did not survive broker restart")
	}
	var restored collection.Envelope
	if json.Unmarshal(msg.Data, &restored) != nil || restored.ProjectID != "project" {
		t.Fatal("tenant scope was not preserved")
	}
	// Full streams reject new data rather than deleting acknowledged backlog.
	cfg := (func() jetstream.StreamConfig { v, _ := stream.Info(ctx); return v.Config })()
	cfg.MaxBytes = 1
	if _, err = n.JS.UpdateStream(ctx, cfg); err != nil {
		t.Fatal(err)
	}
	envelope.Events = []collection.Event{{ID: strings.Repeat("c", 100)}}
	if err = n.Publish(ctx, envelope); err == nil {
		t.Fatal("full stream incorrectly acknowledged publication")
	}
}
