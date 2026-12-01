package config

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	DatabaseURL, ExportDir                                                 string
	ClickHouseAddr, Database, User, Password                               string
	ClickHouseCAFile                                                       string
	NATSURL, Credentials, Stream, Subject, Consumer, DLQStream, DLQSubject string
	Concurrency, MaxAttempts, MaxEvents, Replicas                          int
	ProcessingTimeout, AckWait, RetryDelay                                 time.Duration
	DLQMaxBytes                                                            int64
}

var identifier = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,62}$`)

func ValidDatabase(v string) bool { return identifier.MatchString(v) }
func Load(path string) (Config, error) {
	var c Config
	if err := godotenv.Load(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return c, errors.New("cannot read environment file")
	}
	c.DatabaseURL = os.Getenv("DATABASE_URL")
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is required for lifecycle policy")
	}
	c.ExportDir = value("WORKER_EXPORT_DIR", "data/exports")
	if !filepath.IsAbs(c.ExportDir) {
		c.ExportDir = filepath.Join(filepath.Dir(path), c.ExportDir)
	}
	c.ClickHouseAddr = os.Getenv("CLICKHOUSE_ADDR")
	if _, _, err := net.SplitHostPort(c.ClickHouseAddr); err != nil {
		return c, errors.New("CLICKHOUSE_ADDR must be a native TLS host:port")
	}
	c.Database = value("CLICKHOUSE_DATABASE", "neksora")
	if !ValidDatabase(c.Database) {
		return c, errors.New("CLICKHOUSE_DATABASE must be a plain SQL identifier of at most 63 characters")
	}
	c.User = value("CLICKHOUSE_USER", "default")
	c.ClickHouseCAFile = os.Getenv("CLICKHOUSE_TLS_CA_FILE")
	c.Password = os.Getenv("CLICKHOUSE_PASSWORD")
	if c.Password == "" {
		return c, errors.New("CLICKHOUSE_PASSWORD is required")
	}
	c.NATSURL = value("NATS_URL", "nats://127.0.0.1:4222")
	c.Credentials = os.Getenv("NATS_CREDENTIALS_FILE")
	c.Stream = value("NATS_STREAM", "NEKSORA_EVENTS")
	c.Subject = value("NATS_SUBJECT", "neksora.events.v1")
	c.Consumer = value("WORKER_CONSUMER", "analytics-v1")
	c.DLQStream = value("WORKER_DLQ_STREAM", "NEKSORA_EVENTS_DLQ")
	c.DLQSubject = value("WORKER_DLQ_SUBJECT", "neksora.deadletters.v1")
	if c.Stream == c.DLQStream || c.Subject == c.DLQSubject {
		return c, errors.New("dead-letter stream and subject must differ from source")
	}
	for _, s := range []string{c.Subject, c.DLQSubject} {
		if strings.ContainsAny(s, " *>\t\r\n") || strings.HasPrefix(s, ".") || strings.HasSuffix(s, ".") || strings.Contains(s, "..") {
			return c, errors.New("NATS subjects must be concrete subjects")
		}
	}
	for _, s := range []string{c.Stream, c.Consumer, c.DLQStream} {
		if !identifier.MatchString(strings.ReplaceAll(s, "-", "_")) {
			return c, errors.New("invalid stream or consumer name")
		}
	}
	for _, v := range []struct {
		key               string
		fallback, maximum int
		target            *int
	}{
		{"WORKER_CONCURRENCY", 4, 64, &c.Concurrency}, {"WORKER_MAX_ATTEMPTS", 5, 100, &c.MaxAttempts},
		{"INGESTION_MAX_EVENTS", 100, 10000, &c.MaxEvents}, {"NATS_REPLICAS", 1, 5, &c.Replicas},
	} {
		n, err := strconv.Atoi(value(v.key, strconv.Itoa(v.fallback)))
		if err != nil || n < 1 || n > v.maximum {
			return c, fmt.Errorf("%s must be between 1 and %d", v.key, v.maximum)
		}
		*v.target = n
	}
	for _, v := range []struct {
		key, fallback string
		target        *time.Duration
	}{
		{"WORKER_PROCESSING_TIMEOUT", "20s", &c.ProcessingTimeout}, {"WORKER_ACK_WAIT", "60s", &c.AckWait}, {"WORKER_RETRY_DELAY", "5s", &c.RetryDelay},
	} {
		d, err := time.ParseDuration(value(v.key, v.fallback))
		if err != nil || d <= 0 || d > 5*time.Minute {
			return c, fmt.Errorf("%s must be positive and at most 5m", v.key)
		}
		*v.target = d
	}
	if c.AckWait < c.ProcessingTimeout+10*time.Second {
		return c, errors.New("WORKER_ACK_WAIT must exceed processing timeout by at least 10s")
	}
	var err error
	c.DLQMaxBytes, err = strconv.ParseInt(value("WORKER_DLQ_MAX_BYTES", "268435456"), 10, 64)
	if err != nil || c.DLQMaxBytes < 1048576 {
		return c, errors.New("WORKER_DLQ_MAX_BYTES must be at least 1048576")
	}
	return c, nil
}
func value(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
