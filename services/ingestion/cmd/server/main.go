package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/neksora/neksora/services/ingestion/internal/broker"
	"github.com/neksora/neksora/services/ingestion/internal/collection"
	"github.com/neksora/neksora/services/ingestion/internal/config"
	"github.com/neksora/neksora/services/ingestion/internal/geolocation"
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
	pc, err := config.PoolConfig(c.DatabaseURL)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	pool, err := pgxpool.NewWithConfig(ctx, pc)
	if err != nil {
		return errors.New("cannot initialize PostgreSQL pool")
	}
	defer pool.Close()
	startup, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	store := collection.Postgres{Pool: pool}
	if store.Ready(startup) != nil {
		return errors.New("PostgreSQL not ready; check connection and run ingestion migrations")
	}
	n, err := broker.Open(c)
	if err != nil {
		return err
	}
	defer n.Conn.Close()
	if n.Ready(startup) != nil {
		return errors.New("JetStream stream not ready; run broker-init and check stream configuration")
	}
	geo := geolocation.Enricher{TrustedProxies: c.TrustedProxies}
	if c.GeoIPDB != "" {
		database, err := geolocation.Open(c.GeoIPDB)
		if err != nil {
			return err
		}
		defer database.Close()
		geo.Database = database
	} else {
		log.Warn("GeoIP enrichment disabled; configure INGESTION_GEOIP_DB")
	}
	api := &collection.API{Geo: geo, Store: store, Broker: n, Log: log, MaxBody: c.MaxBody, MaxEvents: c.MaxEvents, Timeout: c.RequestTimeout, Slots: make(chan struct{}, c.MaxInflight)}
	server := &http.Server{Addr: c.Addr, Handler: api.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: c.RequestTimeout, WriteTimeout: c.RequestTimeout + time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 * 1024}
	result := make(chan error, 1)
	go func() { result <- server.ListenAndServe() }()
	log.Info("ingestion listening", "address", c.Addr)
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case err := <-result:
			if errors.Is(err, http.ErrServerClosed) {
				return nil
			}
			return errors.New("HTTP server failed to listen or serve")
		case <-ticker.C:
			log.Info("ingestion counters", "accepted_events", api.Accepted.Load(), "rejected_requests", api.Rejected.Load(), "suppressed_events", api.Suppressed.Load())
		case <-ctx.Done():
			shutdown, done := context.WithTimeout(context.Background(), 15*time.Second)
			err := server.Shutdown(shutdown)
			done()
			if err != nil {
				_ = server.Close()
				return errors.New("HTTP shutdown timed out")
			}
			log.Info("ingestion stopped")
			return nil
		}
	}
}
