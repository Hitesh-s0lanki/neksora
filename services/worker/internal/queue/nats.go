package queue

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/processing"
)

type NATS struct {
	Conn   *nats.Conn
	JS     jetstream.JetStream
	Config config.Config
}

func Open(c config.Config) (*NATS, error) {
	opts := []nats.Option{nats.Name("neksora-worker"), nats.Timeout(5 * time.Second), nats.MaxReconnects(-1)}
	if c.Credentials != "" {
		opts = append(opts, nats.UserCredentials(c.Credentials))
	}
	nc, err := nats.Connect(c.NATSURL, opts...)
	if err != nil {
		return nil, errors.New("cannot connect to NATS; check worker broker settings")
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		return nil, errors.New("cannot initialize worker JetStream client")
	}
	return &NATS{Conn: nc, JS: js, Config: c}, nil
}
func (n *NATS) Provision(ctx context.Context) error {
	c := n.Config
	if _, err := n.JS.Stream(ctx, c.Stream); err != nil {
		return errors.New("source stream missing; run ingestion broker-init first")
	}
	if _, err := n.JS.CreateOrUpdateStream(ctx, jetstream.StreamConfig{Name: c.DLQStream, Subjects: []string{c.DLQSubject}, Storage: jetstream.FileStorage, Retention: jetstream.LimitsPolicy, Discard: jetstream.DiscardNew, MaxAge: contracts.DeadLetterRetention, MaxBytes: c.DLQMaxBytes, MaxMsgSize: 1048576, Replicas: c.Replicas, Duplicates: 10 * time.Minute}); err != nil {
		return errors.New("cannot provision dead-letter stream; check existing settings")
	}
	_, err := n.JS.CreateConsumer(ctx, c.Stream, jetstream.ConsumerConfig{
		Name: c.Consumer, Durable: c.Consumer, FilterSubject: c.Subject,
		AckPolicy: jetstream.AckExplicitPolicy, AckWait: c.AckWait,
		DeliverPolicy: jetstream.DeliverAllPolicy, MaxDeliver: -1,
		MaxAckPending: c.Concurrency * 2,
	})
	if err != nil {
		return errors.New("cannot provision durable worker consumer; check existing settings")
	}
	return nil
}
func (n *NATS) Consumer(ctx context.Context) (jetstream.Consumer, error) {
	c := n.Config
	if !n.Conn.IsConnected() {
		return nil, errors.New("worker broker disconnected")
	}
	for _, name := range []string{c.Stream, c.DLQStream} {
		stream, err := n.JS.Stream(ctx, name)
		if err != nil {
			return nil, errors.New("worker stream unavailable")
		}
		info, err := stream.Info(ctx)
		if err != nil {
			return nil, errors.New("cannot read worker stream configuration")
		}
		cfg := info.Config
		age := time.Duration(0)
		if name == c.DLQStream {
			age = contracts.DeadLetterRetention
		}
		if cfg.Storage != jetstream.FileStorage || cfg.Retention != jetstream.LimitsPolicy || cfg.Discard != jetstream.DiscardNew || cfg.MaxAge != age || cfg.MaxMsgs > 0 || cfg.MaxMsgsPerSubject > 0 {
			return nil, errors.New("worker streams require file storage and retention without automatic eviction")
		}
		subject := c.Subject
		if name == c.DLQStream {
			subject = c.DLQSubject
		}
		found := false
		for _, s := range cfg.Subjects {
			if s == subject {
				found = true
			}
		}
		if !found {
			return nil, errors.New("worker stream subject mismatch")
		}
	}
	consumer, err := n.JS.Consumer(ctx, c.Stream, c.Consumer)
	if err != nil {
		return nil, errors.New("worker consumer missing; run worker broker-init")
	}
	info, err := consumer.Info(ctx)
	if err != nil {
		return nil, errors.New("cannot inspect worker consumer")
	}
	if info.Config.AckPolicy != jetstream.AckExplicitPolicy || info.Config.AckWait < c.ProcessingTimeout+10*time.Second || info.Config.MaxDeliver != -1 || info.Config.FilterSubject != c.Subject || info.Config.DeliverSubject != "" || info.Config.Durable != c.Consumer || info.Config.DeliverPolicy != jetstream.DeliverAllPolicy || info.Config.InactiveThreshold != 0 {
		return nil, errors.New("unsafe or incompatible worker consumer configuration")
	}
	return consumer, nil
}
func (n *NATS) PublishDeadLetter(ctx context.Context, d processing.DeadLetter) error {
	msg := nats.NewMsg(n.Config.DLQSubject)
	msg.Data = d.Data
	msg.Header.Set("Neksora-Source-Stream", d.Stream)
	msg.Header.Set("Neksora-Source-Sequence", strconv.FormatUint(d.Sequence, 10))
	msg.Header.Set("Neksora-Attempts", strconv.FormatUint(d.Attempts, 10))
	msg.Header.Set("Neksora-Failure-Reason", d.Reason)
	// Include content in the ID so stream recreation cannot suppress unrelated data.
	hash := sha256.Sum256(append([]byte(fmt.Sprintf("%s:%d:", d.Stream, d.Sequence)), d.Data...))
	_, err := n.JS.PublishMsg(ctx, msg, jetstream.WithMsgID(hex.EncodeToString(hash[:])), jetstream.WithExpectStream(n.Config.DLQStream))
	return err
}
func (n *NATS) Run(ctx context.Context, consumer jetstream.Consumer, p *processing.Processor, log *slog.Logger) error {
	var wg sync.WaitGroup
	wg.Go(func() {
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			cleanup, cancel := context.WithTimeout(ctx, 3*time.Second)
			_, err := n.Cleanup(cleanup)
			cancel()
			if err != nil && ctx.Err() == nil {
				log.Warn("processed-message cleanup failed")
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
	for i := 0; i < n.Config.Concurrency; i++ {
		wg.Go(func() {
			for {
				if ctx.Err() != nil {
					return
				}
				msg, err := consumer.Next(jetstream.FetchMaxWait(time.Second))
				if err != nil {
					if ctx.Err() != nil {
						return
					}
					if errors.Is(err, nats.ErrTimeout) || errors.Is(err, context.DeadlineExceeded) {
						continue
					}
					log.Warn("worker fetch unavailable")
					timer := time.NewTimer(500 * time.Millisecond)
					select {
					case <-ctx.Done():
						timer.Stop()
						return
					case <-timer.C:
					}
					continue
				}
				// On shutdown stop pulling, but let this bounded in-flight write finish.
				work, cancel := context.WithTimeout(context.WithoutCancel(ctx), n.Config.ProcessingTimeout)
				if err = p.Handle(work, msg); err != nil {
					log.Warn("worker message remains retryable", "reason", err.Error())
				}
				cancel()
			}
		})
	}
	wg.Wait()
	return nil
}
