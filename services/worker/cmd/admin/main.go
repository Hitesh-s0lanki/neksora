package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/lifecycle"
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
	action := flag.String("action", "check-db", "check-db, migrate, migration-status, broker-init, status, cleanup, dlq-list, dlq-replay, dlq-delete, data-delete, data-export, jobs, jobs-run")
	env := flag.String("env", "../../.env", "environment file")
	migrations := flag.String("migrations", "../../databases/clickhouse/migrations", "migration directory")
	org := flag.String("organization", "", "organization UUID")
	project := flag.String("project", "", "project UUID")
	environment := flag.String("environment", "test", "test or production")
	subjectKind := flag.String("subject-kind", "project", "project, user or visitor")
	subject := flag.String("subject", "", "opaque user ID or visitor UUID")
	sequence := flag.Uint64("sequence", 0, "dead-letter sequence")
	limit := flag.Int("limit", 100, "metadata results (1-1000)")
	flag.Parse()
	c, err := config.Load(*env)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	brokerActions := map[string]bool{"broker-init": true, "cleanup": true, "dlq-list": true, "dlq-delete": true}
	if brokerActions[*action] {
		broker, err := queue.Open(c)
		if err != nil {
			return err
		}
		defer broker.Conn.Close()
		switch *action {
		case "broker-init":
			if err = broker.Provision(ctx); err != nil {
				return err
			}
			fmt.Println("Worker consumer and bounded dead-letter stream ready")
		case "cleanup":
			floor, err := broker.Cleanup(ctx)
			if err != nil {
				return err
			}
			return json.NewEncoder(os.Stdout).Encode(map[string]any{"acknowledged_through": floor})
		case "dlq-list":
			letters, err := broker.Inspect(ctx, *limit)
			if err != nil {
				return errors.New("cannot inspect dead-letter metadata")
			}
			return json.NewEncoder(os.Stdout).Encode(letters)
		case "dlq-delete":
			if *sequence == 0 {
				return errors.New("--sequence required")
			}
			stream, err := broker.JS.Stream(ctx, c.DLQStream)
			if err != nil {
				return errors.New("dead-letter stream unavailable")
			}
			if err = stream.SecureDeleteMsg(ctx, *sequence); err != nil {
				return errors.New("dead-letter deletion failed")
			}
			fmt.Println("Dead letter erased")
		}
		return nil
	}
	db, err := storage.Open(c)
	if err != nil {
		return err
	}
	defer db.Conn.Close()
	if *action == "check-db" {
		if db.Conn.Ping(ctx) != nil {
			return errors.New("ClickHouse connection failed")
		}
		fmt.Println("ClickHouse native TLS connection successful")
		return nil
	}
	pool, err := lifecycle.OpenPool(ctx, c.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if *action == "migrate" {
		if err = lifecycle.MigrationLock(ctx, pool, c.ClickHouseAddr+"/"+c.Database, func() error { return db.Migrate(ctx, *migrations) }); err != nil {
			return err
		}
		fmt.Println("ClickHouse migrations verified and applied")
		return nil
	}
	if *action == "migration-status" {
		rows, err := db.Conn.Query(ctx, "SELECT name,any(checksum),uniqExact(step) FROM "+c.Database+".schema_migrations GROUP BY name ORDER BY name")
		if err != nil {
			return errors.New("migration ledger unavailable")
		}
		defer rows.Close()
		type migration struct {
			Name     string `json:"name"`
			Checksum string `json:"checksum"`
			Steps    uint64 `json:"steps"`
		}
		all := []migration{}
		for rows.Next() {
			var m migration
			if err = rows.Scan(&m.Name, &m.Checksum, &m.Steps); err != nil {
				return err
			}
			all = append(all, m)
		}
		if err = rows.Err(); err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(all)
	}
	broker, err := queue.Open(c)
	if err != nil {
		return err
	}
	defer broker.Conn.Close()
	policy := &lifecycle.Service{Pool: pool, Storage: db, Broker: broker, ExportDir: c.ExportDir}
	if err = policy.Ready(ctx); err != nil {
		return err
	}
	switch *action {
	case "status":
		if err = db.Ready(ctx); err != nil {
			return err
		}
		if _, err = broker.Consumer(ctx); err != nil {
			return err
		}
		status, err := broker.Status(ctx)
		if err != nil {
			return errors.New("cannot read broker status")
		}
		return json.NewEncoder(os.Stdout).Encode(status)
	case "data-delete", "data-export":
		kind := "delete"
		if *action == "data-export" {
			kind = "export"
		}
		id, err := policy.Enqueue(ctx, lifecycle.Scope{OrganizationID: *org, ProjectID: *project, Environment: *environment}, kind, *subjectKind, *subject)
		if err != nil {
			return fmt.Errorf("cannot enqueue %s job: %w", kind, err)
		}
		return json.NewEncoder(os.Stdout).Encode(map[string]string{"job_id": id, "state": "pending"})
	case "jobs":
		jobs, err := policy.Jobs(ctx)
		if err != nil {
			return errors.New("cannot read lifecycle jobs")
		}
		return json.NewEncoder(os.Stdout).Encode(jobs)
	case "jobs-run":
		for i := 0; i < *limit; i++ {
			ran, err := policy.RunOne(ctx)
			if err != nil {
				return err
			}
			if !ran {
				break
			}
		}
		fmt.Println("Due lifecycle jobs processed")
		return nil
	case "dlq-replay":
		if *sequence == 0 {
			return errors.New("--sequence required")
		}
		if err = broker.Replay(ctx, *sequence, policy.Guard); err != nil {
			return fmt.Errorf("replay failed: %w", err)
		}
		fmt.Println("Dead letter replayed or suppressed by lifecycle policy")
		return nil
	default:
		return errors.New("unknown admin action")
	}
}
