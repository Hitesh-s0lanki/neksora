# Analytics worker

Go worker for the existing ingestion pipeline:

```text
SDK → Go ingestion → NATS JetStream → Go worker → ClickHouse
                        ↓ failed processing
                   JetStream dead letters
```

The worker writes each accepted SDK envelope as one synchronous native ClickHouse
batch. It uses verified TLS (port 9440 for the supplied Cloud instance), a durable
pull consumer shared by worker replicas, bounded concurrency, delayed retries,
and explicit acknowledged completion. It does not need a public HTTP endpoint
or PostgreSQL credentials. PostgreSQL remains ingestion's project configuration
and quota store.

## Setup

Go 1.26+ is required. Run these commands from the repository root. Configure the
root `.env` using `.env.example`; existing deployment environment variables take
precedence. Real credentials belong only in ignored environment files or your
deployment secret store. `--env` can select a different file.

```sh
npm run worker:db-check
npm run worker:migrate
docker compose -f infra/compose/ingestion.yml up -d
npm run ingestion:broker-init
npm run worker:broker-init
npm run worker:status
```

Run ingestion and the worker in separate terminals:

```sh
npm run ingestion:start
```

```sh
npm run worker:start
```

Provision a test project through the ingestion CLI, or reuse the test key already
stored in `.env`. SDK batches accepted by ingestion become available through
`neksora.events`. No public collector or worker has been deployed by these steps.
The local broker is a development single-node configuration, not production HA.

## Storage and duplicate delivery

`worker:migrate` creates the configured database (default `neksora`), the raw
`events_raw` table, and the deduplicated `events` view. The initial migration uses
idempotent DDL. ClickHouse DDL is not transactional; a failed run can be rerun.
Add a new migration for future schema changes rather than editing applied SQL.
The runner records full-file checksums and per-statement checkpoints under a
PostgreSQL advisory transaction lock; changed applied files are rejected.

Use the **`events` view for analytics**, filtering by authorized organization and
project. It reads `events_raw FINAL`, so duplicate project/event IDs count once
before background merges finish. `ReplacingMergeTree` alone does not guarantee
immediate deduplicated counts on the raw table. The key includes organization,
project, and event ID; hash partitions keep repeats together even if their event
timestamps differ. Identical IDs in different projects remain separate.

The original receipt time selects the latest version for an event. Event IDs
identify immutable events; conflicting payloads with the same ID are unsupported.
A stable insert deduplication token additionally reduces identical-envelope
retries, but correctness must not depend on ClickHouse's bounded deduplication
window. Native inserts are synchronous; source acknowledgment follows a successful
write. If the worker crashes after writing and before acknowledging, a subsequent
delivery can safely write again when queries use the deduplicated view.

Defaults are four concurrent envelope writes, a 20-second processing deadline,
60-second broker acknowledgment wait, and five processing attempts with five
seconds between retries. After the write, a separate bounded five-second window
allows dead-letter publication and source acknowledgment even if the write used
the entire processing deadline. The broker consumer permits unlimited redelivery so a
dead-letter outage cannot exhaust a delivery ceiling and strand the source data.
After repeated storage failures, recovery requires the dead-letter workflow rather
than automatic continued database retries. No permanent-error classification is
assumed from a database error string.

## Failure handling and shutdown

- Unsupported, malformed, or invalid envelopes go directly to dead letters.
- A failed database write schedules a delayed retry; no success acknowledgment.
- After the attempt limit, the original bytes are published to the file-backed
  dead-letter stream with source stream/sequence, attempt count, and a safe reason
  in headers. Only after publish acknowledgment is the original acknowledged.
- If dead-letter publication or source acknowledgment fails, the original remains
  eligible for redelivery. Dead-letter publication has a stable message ID to
  reduce duplicates during uncertain outcomes.
- Events are revalidated relative to their original receipt time so an old backlog
  is not rejected just because it took days to process.
- On SIGINT/SIGTERM, workers stop fetching and finish bounded in-flight processing
  before closing their connections. Broker fetch waits are limited to one second.

Startup checks ClickHouse schema access, both streams, and explicit-ack consumer
settings. It does not silently recreate or alter infrastructure. Run the explicit
broker initialization command when setting up a new environment. Logs include
safe processing state and project/event counts, never payloads or credentials.

## Retention and remaining scope

The source stream uses limits retention, with automatic cleanup of the contiguous
acknowledged prefix every five seconds. Unprocessed messages remain protected.
Dead letters expire after 30 days; events have a 90-day TTL and immediate logical
expiry. Export artifacts expire after seven days. Privileged lifecycle jobs and
guarded replay consult permanent suppression markers before writing deleted data.

The `sessions` view derives session metrics from deduplicated retained events;
ingestion GeoIP enrichment and SDK dimensions are preserved. Inspection/replay,
export/deletion and migration tracking are implemented. Metrics export, load
benchmarks and production deployment remain release work. Client identity is an
unverified analytics assertion and does not authorize customer profile changes.

## Tests

```sh
npm run worker:check
WORKER_CLICKHOUSE_TEST=1 go -C services/worker test -race ./internal/storage -run TestClickHouseIntegration -count=1 -v
WORKER_CLICKHOUSE_TEST=1 go -C services/worker test -race ./internal/queue -run TestBrokerClickHouseIntegration -count=1 -v
```

Normal tests require no external database or Docker. They cover configuration
validation/precedence, envelope validation, old backlogs, database-before-ack
ordering, retries, exhausted attempts, dead-letter failures, acknowledgment loss,
and real JetStream redelivery/dead-letter routing with an isolated embedded server.

The opt-in ClickHouse test creates a uniquely named test database, reruns migrations,
writes repeated events, checks immediate deduplicated counts and project isolation,
and removes that database afterward. It never drops the configured event database.
The broker-to-ClickHouse integration test additionally checks actual message
delivery, processing, source acknowledgment, and deduplicated storage together.
CI runs normal tests with race detection and the database/pipeline integrations
against disposable containers. Credentialed cloud integration still needs opt-in.
Set `CLICKHOUSE_TLS_CA_FILE` to a PEM bundle only when a self-hosted instance uses
an additional certificate authority; TLS verification is never disabled.

References: [ClickHouse Go client](https://clickhouse.com/docs/integrations/go),
[ReplacingMergeTree](https://clickhouse.com/docs/engines/table-engines/mergetree-family/replacingmergetree),
and [JetStream pull consumers](https://examples.nats.io/examples/jetstream/pull-consumer/go).

## Lifecycle and operations

See [pipeline operations](../../docs/pipeline-operations.md) for source cleanup,
30-day dead letters, 90-day event TTL, private seven-day exports, durable deletion
jobs, guarded replay, session processing, migration checksums and recovery rules.
The worker now requires PostgreSQL `DATABASE_URL` for suppression/job policy and
`WORKER_EXPORT_DIR` for a shared private export directory. Run ingestion migrations,
worker migrations and `worker:broker-init` before starting the updated services.
