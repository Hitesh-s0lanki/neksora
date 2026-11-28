package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/queue"
	"github.com/neksora/neksora/services/worker/internal/storage"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	action := flag.String("action", "check-db", "check-db, migrate, broker-init, status")
	env := flag.String("env", "../../.env", "environment file")
	migrations := flag.String("migrations", "../../databases/clickhouse/migrations", "migration directory")
	flag.Parse()
	c, err := config.Load(*env)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if *action == "broker-init" {
		broker, err := queue.Open(c)
		if err != nil {
			return err
		}
		defer broker.Conn.Close()
		if err = broker.Provision(ctx); err != nil {
			return err
		}
		fmt.Println("Worker consumer and dead-letter stream ready")
		return nil
	}
	db, err := storage.Open(c)
	if err != nil {
		return err
	}
	defer db.Conn.Close()
	switch *action {
	case "check-db":
		if db.Conn.Ping(ctx) != nil {
			return errors.New("ClickHouse connection failed; check TLS, credentials, and network access")
		}
		fmt.Println("ClickHouse native TLS connection successful")
		return nil
	case "migrate":
		if err = db.Migrate(ctx, *migrations); err != nil {
			return err
		}
		fmt.Println("ClickHouse event schema ready")
		return nil
	case "status":
		if err = db.Ready(ctx); err != nil {
			return err
		}
		broker, err := queue.Open(c)
		if err != nil {
			return err
		}
		defer broker.Conn.Close()
		if _, err = broker.Consumer(ctx); err != nil {
			return err
		}
		fmt.Println("ClickHouse and worker broker dependencies ready")
		return nil
	default:
		return errors.New("unknown worker admin action")
	}
}
