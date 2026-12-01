package config

import (
	"errors"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
)

type Config struct {
	GeoIPDB                                   string
	TrustedProxies                            []netip.Prefix
	DatabaseURL, MigrationURL, Addr           string
	NATSURL, NATSCredentials, Stream, Subject string
	MaxBody                                   int64
	MaxEvents, MaxInflight, Replicas          int
	MaxStreamBytes                            int64
	RequestTimeout                            time.Duration
}

func Load(path string) (Config, error) {
	var c Config
	if err := godotenv.Load(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return c, errors.New("cannot read environment file")
	}
	c.DatabaseURL = os.Getenv("DATABASE_URL")
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is required")
	}
	c.MigrationURL = value("DATABASE_URL_UNPOOLED", c.DatabaseURL)
	c.GeoIPDB = os.Getenv("INGESTION_GEOIP_DB")
	if c.GeoIPDB != "" && !filepath.IsAbs(c.GeoIPDB) {
		c.GeoIPDB = filepath.Join(filepath.Dir(path), c.GeoIPDB)
	}
	if raw := os.Getenv("INGESTION_TRUSTED_PROXY_CIDRS"); raw != "" {
		for _, item := range strings.Split(raw, ",") {
			prefix, err := netip.ParsePrefix(strings.TrimSpace(item))
			if err != nil || prefix.Bits() == 0 {
				return c, errors.New("INGESTION_TRUSTED_PROXY_CIDRS requires explicit proxy CIDRs, not a default route")
			}
			c.TrustedProxies = append(c.TrustedProxies, prefix.Masked())
		}
	}
	c.Addr = value("INGESTION_ADDR", "127.0.0.1:8080")
	c.NATSURL = value("NATS_URL", "nats://127.0.0.1:4222")
	c.NATSCredentials = os.Getenv("NATS_CREDENTIALS_FILE")
	c.Stream = value("NATS_STREAM", "NEKSORA_EVENTS")
	c.Subject = value("NATS_SUBJECT", "neksora.events.v1")
	var err error
	for _, field := range []struct {
		key      string
		fallback int
		target   *int
	}{
		{"INGESTION_MAX_EVENTS", 100, &c.MaxEvents},
		{"INGESTION_MAX_INFLIGHT", 64, &c.MaxInflight},
		{"NATS_REPLICAS", 1, &c.Replicas},
	} {
		*field.target, err = strconv.Atoi(value(field.key, strconv.Itoa(field.fallback)))
		if err != nil || *field.target < 1 {
			return c, fmt.Errorf("%s must be a positive integer", field.key)
		}
	}
	c.MaxBody, err = strconv.ParseInt(value("INGESTION_MAX_BODY_BYTES", "524288"), 10, 64)
	if err != nil || c.MaxBody < 1024 || c.MaxBody > 524288 {
		return c, errors.New("INGESTION_MAX_BODY_BYTES must be between 1024 and 524288")
	}
	c.MaxStreamBytes, err = strconv.ParseInt(value("NATS_MAX_BYTES", "1073741824"), 10, 64)
	if err != nil || c.MaxStreamBytes < 1048576 {
		return c, errors.New("NATS_MAX_BYTES must be at least 1048576")
	}
	c.RequestTimeout, err = time.ParseDuration(value("INGESTION_REQUEST_TIMEOUT", "10s"))
	if err != nil || c.RequestTimeout <= 0 || c.RequestTimeout > 30*time.Second {
		return c, errors.New("INGESTION_REQUEST_TIMEOUT must be positive and at most 30s")
	}
	return c, nil
}

func value(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// Do not expose driver errors: connection errors can contain credentials and hosts.
func PoolConfig(raw string) (*pgxpool.Config, error) {
	c, err := pgxpool.ParseConfig(raw)
	if err != nil {
		return nil, errors.New("invalid PostgreSQL connection configuration")
	}
	c.MaxConns = 10
	c.MinConns = 0
	c.ConnConfig.ConnectTimeout = 5 * time.Second
	// Compatible with transaction poolers; avoids server-side prepared statements.
	c.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	return c, nil
}
