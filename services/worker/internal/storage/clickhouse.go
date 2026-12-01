package storage

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/ClickHouse/clickhouse-go/v2/lib/driver"
	"github.com/google/uuid"
	"github.com/neksora/neksora/packages/contracts"
	"github.com/neksora/neksora/services/worker/internal/config"
)

type ClickHouse struct {
	Conn     driver.Conn
	Database string
}

func Open(c config.Config) (*ClickHouse, error) {
	tlsConfig := &tls.Config{MinVersion: tls.VersionTLS12}
	if c.ClickHouseCAFile != "" {
		pem, err := os.ReadFile(c.ClickHouseCAFile)
		if err != nil {
			return nil, errors.New("cannot read ClickHouse CA certificate")
		}
		roots, err := x509.SystemCertPool()
		if err != nil {
			roots = x509.NewCertPool()
		}
		if !roots.AppendCertsFromPEM(pem) {
			return nil, errors.New("invalid ClickHouse CA certificate")
		}
		tlsConfig.RootCAs = roots
	}
	// Connect to default so the explicit migration command can create our database.
	conn, err := clickhouse.Open(&clickhouse.Options{
		Addr: []string{c.ClickHouseAddr}, Protocol: clickhouse.Native,
		TLS:         tlsConfig,
		Auth:        clickhouse.Auth{Database: "default", Username: c.User, Password: c.Password},
		DialTimeout: 15 * time.Second, ReadTimeout: c.ProcessingTimeout,
		MaxOpenConns: c.Concurrency + 2, MaxIdleConns: c.Concurrency,
	})
	if err != nil {
		return nil, errors.New("cannot initialize ClickHouse client")
	}
	return &ClickHouse{Conn: conn, Database: c.Database}, nil
}
func (s *ClickHouse) Ready(ctx context.Context) error {
	if err := s.Conn.Ping(ctx); err != nil {
		return errors.New("ClickHouse connection failed; check TLS, credentials, and network access")
	}
	if err := s.Conn.Exec(ctx, "SELECT * FROM "+s.Database+".events LIMIT 0"); err != nil {
		return errors.New("ClickHouse event schema is unavailable; run worker migrations")
	}
	var steps uint64
	if err := s.Conn.QueryRow(ctx, "SELECT uniqExact(step) FROM "+s.Database+".schema_migrations WHERE name='003_retention_sessions.sql' AND step IN (1,2,3)").Scan(&steps); err != nil || steps != 3 {
		return errors.New("ClickHouse lifecycle migrations are incomplete; run worker migrations")
	}
	if err := s.Conn.Exec(ctx, "SELECT * FROM "+s.Database+".sessions LIMIT 0"); err != nil {
		return errors.New("ClickHouse session schema is unavailable")
	}
	if err := s.Conn.Exec(ctx, "SELECT customer_id FROM "+s.Database+".analytics_events LIMIT 0"); err != nil {
		return errors.New("customer identity migration unavailable; run worker migrations")
	}
	return nil
}
func (s *ClickHouse) Write(ctx context.Context, e contracts.Envelope) error {
	raw, err := json.Marshal(e)
	if err != nil {
		return errors.New("invalid envelope")
	}
	hash := sha256.Sum256(raw)
	ctx = clickhouse.Context(ctx, clickhouse.WithSettings(clickhouse.Settings{"insert_deduplication_token": hex.EncodeToString(hash[:]), "async_insert": 0}))
	batch, err := s.Conn.PrepareBatch(ctx, "INSERT INTO "+s.Database+".events_raw (organization_id, project_id, environment, event_id, schema_version, timestamp, received_at, version, type, name, mode, anonymous_id, user_id, group_id, properties, context, sdk_name, sdk_version)")
	if err != nil {
		return errors.New("cannot prepare ClickHouse event batch")
	}
	defer batch.Close()
	org, err := uuid.Parse(e.OrganizationID)
	if err != nil {
		return errors.New("invalid organization UUID")
	}
	project, err := uuid.Parse(e.ProjectID)
	if err != nil {
		return errors.New("invalid project UUID")
	}
	for _, event := range e.Events {
		id, err := uuid.Parse(event.ID)
		if err != nil {
			return errors.New("invalid event UUID")
		}
		properties, err := json.Marshal(event.Properties)
		if err != nil {
			return errors.New("invalid properties")
		}
		eventContext, err := json.Marshal(event.Context)
		if err != nil {
			return errors.New("invalid event context")
		}
		if err = batch.Append(org, project, e.Environment, id, uint16(event.SchemaVersion), event.Timestamp.UTC(), e.ReceivedAt.UTC(), uint64(e.ReceivedAt.UnixMicro()), event.Type, event.Name, event.Mode, event.AnonymousID, event.UserID, event.GroupID, string(properties), string(eventContext), e.SDK.Name, e.SDK.Version); err != nil {
			return errors.New("cannot append ClickHouse event")
		}
	}
	if err = batch.Send(); err != nil {
		return errors.New("ClickHouse event batch write failed")
	}
	return nil
}
