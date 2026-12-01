package storage

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/neksora/neksora/packages/contracts"
)

func (s *ClickHouse) VisitorAliases(ctx context.Context, org, project, environment, user string) ([]string, error) {
	rows, err := s.Conn.Query(ctx, "SELECT DISTINCT anonymous_id FROM "+s.Database+".events_raw FINAL WHERE organization_id=? AND project_id=? AND environment=? AND user_id=? AND anonymous_id!=''", org, project, environment, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
func (s *ClickHouse) DeleteSuppressed(ctx context.Context, org, project, environment string, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	ctx = clickhouse.Context(ctx, clickhouse.WithSettings(clickhouse.Settings{"mutations_sync": 2}))
	return s.Conn.Exec(ctx, "ALTER TABLE "+s.Database+".events_raw DELETE WHERE organization_id=? AND project_id=? AND environment=? AND (has(?,?) OR has(?,lower(hex(SHA256(concat('user',char(0),user_id))))) OR has(?,lower(hex(SHA256(concat('visitor',char(0),lower(anonymous_id)))))))", org, project, environment, keys, contracts.SubjectHash("project", "*"), keys, keys)
}
func (s *ClickHouse) Export(ctx context.Context, org, project, environment, kind, value, path string) (err error) {
	query := "SELECT toString(event_id),schema_version,timestamp,received_at,type,name,mode,anonymous_id,user_id,group_id,properties,context,sdk_name,sdk_version FROM " + s.Database + ".events WHERE organization_id=? AND project_id=? AND environment=?"
	args := []any{org, project, environment}
	switch kind {
	case "user":
		query += " AND (user_id=? OR anonymous_id IN (SELECT anonymous_id FROM " + s.Database + ".events WHERE organization_id=? AND project_id=? AND environment=? AND user_id=? AND anonymous_id!=''))"
		args = append(args, value, org, project, environment, value)
	case "visitor":
		query += " AND anonymous_id=?"
		args = append(args, value)
	case "project":
	default:
		return errors.New("invalid export subject")
	}
	query += " ORDER BY timestamp,event_id"
	rows, err := s.Conn.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	temporary := path + ".part"
	file, err := os.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	defer func() {
		file.Close()
		if err != nil {
			os.Remove(temporary)
		}
	}()
	writer := bufio.NewWriterSize(file, 64*1024)
	bytes := 0
	for rows.Next() {
		var event contracts.Event
		var received time.Time
		var properties, eventContext string
		var sdk contracts.SDK
		var schema uint16
		if err = rows.Scan(&event.ID, &schema, &event.Timestamp, &received, &event.Type, &event.Name, &event.Mode, &event.AnonymousID, &event.UserID, &event.GroupID, &properties, &eventContext, &sdk.Name, &sdk.Version); err != nil {
			return err
		}
		event.SchemaVersion = int(schema)
		event.Consent.Analytics = true
		if err = json.Unmarshal([]byte(properties), &event.Properties); err != nil {
			return err
		}
		if err = json.Unmarshal([]byte(eventContext), &event.Context); err != nil {
			return err
		}
		// Ordinary exports do not spread profile email into event downloads.
		contracts.RedactEmailProperties(event.Properties)
		row := struct {
			OrganizationID string          `json:"organization_id"`
			ProjectID      string          `json:"project_id"`
			Environment    string          `json:"environment"`
			ReceivedAt     time.Time       `json:"received_at"`
			SDK            contracts.SDK   `json:"sdk"`
			Event          contracts.Event `json:"event"`
		}{org, project, environment, received, sdk, event}
		raw, e := json.Marshal(row)
		if e != nil {
			return e
		}
		bytes += len(raw) + 1
		if bytes > 512*1024*1024 {
			return errors.New("export exceeds 512 MiB; narrow the subject")
		}
		if _, err = writer.Write(raw); err != nil {
			return err
		}
		if err = writer.WriteByte('\n'); err != nil {
			return err
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = writer.Flush(); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	return os.Rename(temporary, path)
}
