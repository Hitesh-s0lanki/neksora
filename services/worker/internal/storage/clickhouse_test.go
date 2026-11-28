package storage

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/neksora/neksora/services/worker/internal/config"
	"github.com/neksora/neksora/services/worker/internal/testutil"
)

func TestClickHouseIntegration(t *testing.T) {
	if os.Getenv("WORKER_CLICKHOUSE_TEST") != "1" {
		t.Skip("set WORKER_CLICKHOUSE_TEST=1 to use an isolated database on configured ClickHouse")
	}
	c, err := config.Load("../../../../.env")
	if err != nil {
		t.Fatal(err)
	}
	c.Database = "neksora_test_" + stringsWithoutHyphens(uuid.NewString())
	db, err := Open(c)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Conn.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	defer func() {
		cleanup, done := context.WithTimeout(context.Background(), 30*time.Second)
		defer done()
		if db.Conn.Exec(cleanup, "DROP DATABASE IF EXISTS "+c.Database+" SYNC") != nil {
			t.Error("isolated ClickHouse test database cleanup failed")
		}
	}()
	for i := 0; i < 2; i++ {
		if err = db.Migrate(ctx, "../../../../databases/clickhouse/migrations"); err != nil {
			t.Fatal(err)
		}
	}
	if err = db.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	e := testutil.Envelope()
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	// Same ID in a later SDK batch and on a different event date must still count
	// once, without waiting for background ClickHouse merges.
	e.ReceivedAt = e.ReceivedAt.Add(time.Second)
	e.Events[0].Timestamp = e.Events[0].Timestamp.Add(-24 * time.Hour)
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	var count uint64
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events WHERE project_id = ?", e.ProjectID).Scan(&count); err != nil {
		t.Fatal("deduplicated view query failed")
	}
	if count != 1 {
		t.Fatalf("retries inflated metrics: count=%d", count)
	}
	e.ProjectID = uuid.NewString()
	if err = db.Write(ctx, e); err != nil {
		t.Fatal(err)
	}
	if err = db.Conn.QueryRow(ctx, "SELECT count() FROM "+c.Database+".events").Scan(&count); err != nil {
		t.Fatal("scope query failed")
	}
	if count != 2 {
		t.Fatal("event IDs from separate projects incorrectly deduplicated")
	}
}
func stringsWithoutHyphens(s string) string {
	b := make([]byte, 0, len(s))
	for _, v := range []byte(s) {
		if v != '-' {
			b = append(b, v)
		}
	}
	return string(b)
}
