package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/lifecycle"
	"github.com/neksora/neksora/services/worker/internal/processing"
	"github.com/neksora/neksora/services/worker/internal/queue"
	"github.com/neksora/neksora/services/worker/internal/storage"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error(err.Error())
		os.Exit(1)
	}
}
func run(log *slog.Logger) error {
	env := flag.String("env", "../../.env", "environment file")
	flag.Parse()
	c, err := config.Load(*env)
	if err != nil {
		return err
	}
	db, err := storage.Open(c)
	if err != nil {
		return err
	}
	defer db.Conn.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	startup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err = db.Ready(startup); err != nil {
		return err
	}
	broker, err := queue.Open(c)
	if err != nil {
		return err
	}
	defer broker.Conn.Close()
	consumer, err := broker.Consumer(startup)
	if err != nil {
		return err
	}
	pool, err := lifecycle.OpenPool(startup, c.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	policy := &lifecycle.Service{Pool: pool, Storage: db, Broker: broker, ExportDir: c.ExportDir}
	if err = policy.Ready(startup); err != nil {
		return err
	}
	maintenanceDone := make(chan struct{})
	go func() { defer close(maintenanceDone); policy.Run(ctx, log) }()
	defer func() { stop(); <-maintenanceDone }()
	p := &processing.Processor{Writer: policy, DLQ: policy, Log: log, MaxAttempts: c.MaxAttempts, MaxEvents: c.MaxEvents, RetryDelay: c.RetryDelay}
	log.Info("worker ready", "consumer", c.Consumer, "concurrency", c.Concurrency)
	if broker.Run(ctx, consumer, p, log) != nil {
		return errors.New("worker processing stopped unexpectedly")
	}
	log.Info("worker stopped")
	return nil
}
