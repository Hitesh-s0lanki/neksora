package storage

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/neksora/neksora/services/worker/internal/config"
)

// splitSQL respects quoted strings/identifiers and comments. Migrations cannot
// contain executable multi-statements hidden in comments or escaped semicolons.
func splitSQL(input string) ([]string, error) {
	var result []string
	var statement strings.Builder
	var quote byte
	line, block, escaped := false, false, false
	for i := 0; i < len(input); i++ {
		c := input[i]
		if line {
			if c == '\n' {
				line = false
				statement.WriteByte(' ')
			}
			continue
		}
		if block {
			if c == '*' && i+1 < len(input) && input[i+1] == '/' {
				block = false
				i++
				statement.WriteByte(' ')
			}
			continue
		}
		if quote != 0 {
			statement.WriteByte(c)
			if escaped {
				escaped = false
				continue
			}
			if c == '\\' {
				escaped = true
				continue
			}
			if c == quote {
				if i+1 < len(input) && input[i+1] == quote {
					statement.WriteByte(input[i+1])
					i++
				} else {
					quote = 0
				}
			}
			continue
		}
		if c == '-' && i+1 < len(input) && input[i+1] == '-' {
			line = true
			i++
			continue
		}
		if c == '/' && i+1 < len(input) && input[i+1] == '*' {
			block = true
			i++
			continue
		}
		if c == '\'' || c == '"' || c == '`' {
			quote = c
			statement.WriteByte(c)
			continue
		}
		if c == ';' {
			if s := strings.TrimSpace(statement.String()); s != "" {
				result = append(result, s)
			}
			statement.Reset()
			continue
		}
		statement.WriteByte(c)
	}
	if quote != 0 || block {
		return nil, errors.New("unterminated SQL quote or comment")
	}
	if s := strings.TrimSpace(statement.String()); s != "" {
		result = append(result, s)
	}
	return result, nil
}

// The admin command serializes this runner with a PostgreSQL advisory lock.
// Per-statement checkpoints allow idempotent recovery after nontransactional DDL.
func (s *ClickHouse) Migrate(ctx context.Context, dir string) error {
	if !config.ValidDatabase(s.Database) {
		return errors.New("invalid database name")
	}
	var exists uint8
	if err := s.Conn.QueryRow(ctx, "EXISTS DATABASE "+s.Database).Scan(&exists); err != nil {
		return errors.New("cannot inspect ClickHouse database")
	}
	if exists == 0 {
		if err := s.Conn.Exec(ctx, "CREATE DATABASE IF NOT EXISTS "+s.Database); err != nil {
			return errors.New("cannot create ClickHouse database")
		}
	}
	if err := s.Conn.Exec(ctx, "CREATE TABLE IF NOT EXISTS "+s.Database+".schema_migrations (name String, step UInt32, checksum String, applied_at DateTime64(6,'UTC') DEFAULT now64(6)) ENGINE=MergeTree ORDER BY (name, step)"); err != nil {
		return errors.New("cannot initialize ClickHouse migration ledger")
	}
	files, err := filepath.Glob(filepath.Join(dir, "*.sql"))
	if err != nil || len(files) == 0 {
		return errors.New("no ClickHouse migrations found")
	}
	sort.Strings(files)
	type checkpoint struct {
		hash  string
		steps map[uint32]bool
	}
	applied := map[string]*checkpoint{}
	rows, err := s.Conn.Query(ctx, "SELECT name, step, any(checksum), uniqExact(checksum) FROM "+s.Database+".schema_migrations GROUP BY name,step")
	if err != nil {
		return errors.New("cannot read ClickHouse migration ledger")
	}
	for rows.Next() {
		var name, hash string
		var step uint32
		var hashes uint64
		if err = rows.Scan(&name, &step, &hash, &hashes); err != nil {
			rows.Close()
			return err
		}
		if hashes != 1 {
			rows.Close()
			return errors.New("conflicting migration checksums")
		}
		if applied[name] == nil {
			applied[name] = &checkpoint{hash: hash, steps: map[uint32]bool{}}
		}
		if applied[name].hash != hash {
			rows.Close()
			return errors.New("conflicting migration checksums")
		}
		applied[name].steps[step] = true
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	known := map[string]bool{}
	for _, file := range files {
		known[filepath.Base(file)] = true
	}
	for name := range applied {
		if !known[name] {
			return fmt.Errorf("applied migration missing from source: %s", name)
		}
	}
	// Verify every file before executing any new DDL.
	type migration struct {
		name, hash string
		statements []string
	}
	migrations := []migration{}
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			return errors.New("cannot read ClickHouse migration")
		}
		hash := sha256.Sum256(raw)
		checksum := hex.EncodeToString(hash[:])
		name := filepath.Base(file)
		if prior := applied[name]; prior != nil && prior.hash != checksum {
			return fmt.Errorf("migration checksum changed: %s", name)
		}
		statements, err := splitSQL(strings.ReplaceAll(string(raw), "{database}", s.Database))
		if err != nil {
			return fmt.Errorf("invalid SQL in %s", name)
		}
		migrations = append(migrations, migration{name, checksum, statements})
	}
	for _, m := range migrations {
		for i, statement := range m.statements {
			step := uint32(i + 1)
			if prior := applied[m.name]; prior != nil && prior.steps[step] {
				continue
			}
			if err = s.Conn.Exec(ctx, statement); err != nil {
				return fmt.Errorf("ClickHouse migration failed: %s step %d", m.name, step)
			}
			if err = s.Conn.Exec(ctx, "INSERT INTO "+s.Database+".schema_migrations(name,step,checksum) VALUES (?,?,?)", m.name, step, m.hash); err != nil {
				return errors.New("cannot checkpoint ClickHouse migration")
			}
		}
	}
	return nil
}
