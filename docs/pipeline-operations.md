# Pipeline operations and data lifecycle

Implemented and validated on 29 November 2026 (Asia/Kolkata).

## Current behavior

| Area | Behavior |
| --- | --- |
| Live verification | Readback is scoped to the test visit; the test waits for every event it asserts, regardless of worker batch order |
| Source JetStream | Every five seconds, remove only the contiguous acknowledged prefix of the configured durable worker |
| Dead letters | File-backed, bounded by bytes, reject new publications when full, expire after 30 days; successful replay erases its source letter |
| Events | 90 days by event timestamp; logical expiry is immediate in `events`, physical removal uses ClickHouse TTL |
| Exports | Private JSONL artifacts, 512 MiB maximum, expire seven days after completion; abandoned pending exports expire seven days after request |
| Deletion | Durable project/user/visitor suppression markers, queued physical deletion, broker redaction and export invalidation |
| Retries and replay | Consult the same suppression markers and 90-day retention cutoff before writing |
| Sessions | `sessions` derives deduplicated first/last events, duration, pageviews, engagement time, landing page, person and dimensions from retained events |
| Migrations | Full-file SHA-256 checksums, per-statement checkpoints, and an administrative PostgreSQL transaction advisory lock |

The previous live test could finish polling when only purchase, pageview and the
redaction probe had arrived, then fail an assertion for an earlier batch still
being processed. It now waits for all required events. Its `/events?visit=...`
readback excludes unrelated traffic that could otherwise fill the latest-100 window.
This corrects verification without relaxing delivery or payload assertions.

## Apply and inspect

Stop the old ingestion and worker processes before introducing deletion jobs.
Older workers do not consult the new policy and must not remain connected.

```sh
npm run ingestion:migrate
npm run worker:migrate
npm run worker:broker-init
npm run ingestion:start
npm run worker:start
npm run demo
```

The worker now requires `DATABASE_URL` as well as ClickHouse and NATS settings.
Startup verifies the PostgreSQL lifecycle schema, completed ClickHouse lifecycle
migration checkpoints, and the derived session view. Policy read failures fail
closed; they do not permit a raw fallback write.

```sh
npm run worker:status
go -C services/worker run ./cmd/admin --action migration-status
go -C services/worker run ./cmd/admin --action cleanup
npm run test:live:running
```

Status reports source/DLQ message counts, bytes, limits, oldest message time,
unprocessed and in-flight counts, and the durable acknowledgment floor.
Monitor these values and cleanup warnings. Sustained growth means consumers,
permissions, storage or downstream writes need attention; byte limits deliberately
reject new writes rather than silently discarding accepted, unprocessed events.

Cleanup requires a dedicated, single-subject source stream and exactly the
configured durable consumer with explicit acknowledgments, delivery from the
beginning, unlimited retries and no inactivity expiry. It refuses unexpected
consumers/subjects. The acknowledged prefix is safe even when later batches finish
first. Never reset/delete this consumer or attach another while cleanup is running.
A new independent consumer needs its own stream or an explicitly designed fan-out.

No unprocessed source messages are removed merely because the worker is offline.
Backlog past event retention is suppressed on recovery, then acknowledged and
cleaned. A DLQ publication failure leaves the original source retryable.

## Dead-letter tools

```sh
go -C services/worker run ./cmd/admin --action dlq-list --limit 100
go -C services/worker run ./cmd/admin --action dlq-replay --sequence SEQUENCE
go -C services/worker run ./cmd/admin --action dlq-delete --sequence SEQUENCE
```

Inspection emits metadata rather than event properties or identity values. Replay
validates the existing envelope against its original acceptance time, then applies
current retention and deletion policy under the project lifecycle lock. It
publishes the retained events durably before erasing the letter. Replaying a
completely suppressed batch erases it without publishing data. Stable replay IDs
and event IDs protect retries after lost responses. A full/unavailable source
stream leaves the letter intact.

Malformed/unsupported payloads are not automatically repaired or replayed.
Unparseable or unscoped letters cannot reliably be attributed to a tenant; they
expire under the 30-day policy, or an operator can explicitly erase their sequence.
Do not guess ownership from arbitrary text or replay raw messages outside the
policy guard. Redaction preserves unrelated events in valid mixed envelopes by
publishing a replacement before securely deleting the original.

## Export and deletion jobs

These are privileged administrative CLI operations, not public browser endpoints.
Always supply the organization, project and environment explicitly. The service
verifies the project's organization/environment before accepting a request.

```sh
go -C services/worker run ./cmd/admin --action data-export \
  --organization ORGANIZATION_UUID --project PROJECT_UUID --environment test \
  --subject-kind user --subject APPLICATION_USER_ID

go -C services/worker run ./cmd/admin --action data-delete \
  --organization ORGANIZATION_UUID --project PROJECT_UUID --environment test \
  --subject-kind user --subject APPLICATION_USER_ID

go -C services/worker run ./cmd/admin --action jobs
go -C services/worker run ./cmd/admin --action jobs-run --limit 100
```

Use `--subject-kind visitor --subject VISITOR_UUID` for one browser, or
`--subject-kind project` for all events in the selected scope. Project deletion
permanently suppresses future collection in that project/environment; use a new
project for future collection. A project-scoped job never implies all projects in
an organization. User IDs remain application-provided analytics identifiers, not
proof of authentication.

The CLI returns a job ID. The running worker executes due jobs every 15 seconds;
`jobs-run` can process them immediately. A pending job is not a completed deletion.
Failures retain the job with a sanitized error and a one-minute retry delay.
PostgreSQL row locks prevent two workers from executing the same job concurrently.
Project advisory locks serialize writes, replay, export and deletion operations.
Deletion jobs are prioritized over exports.

A user deletion first commits its primary suppression marker. Alias discovery is
a separate durable stage, so downstream outages cannot prevent acceptance of the
primary marker. It discovers browser visitors in stored events and pending broker
messages, commits their markers, then removes all matching ClickHouse rows,
redacts source/DLQ batches, and invalidates existing or pending exports for that
scope. Synchronous ClickHouse mutations must finish before the deletion job is
complete. Markers remain permanent. Temporary subject values are cleared when
alias discovery/job execution no longer needs them.

Ingestion suppresses deleted identifiers without forwarding them. A successful
response can contain `accepted: 0` and a nonzero `suppressed`; the SDK treats it as
completed delivery, not a reason to retry. Suppression counts are included in the
collector's counters. Worker writes and dead-letter publications independently
apply the same policy, closing the race between collection and deletion.

If a later identity event connects a deleted user to a previously unknown browser,
its visitor marker and an additional cleanup job are persisted. Anonymous activity
cannot be attributed to a real person before an identity link exists. Deletion
covers declared user/visitor IDs and discovered links; it cannot infer unrelated
anonymous sessions, arbitrary personal data in custom properties, or another
browser that was never identified.

## Export storage and recovery

Set `WORKER_EXPORT_DIR` to a private durable directory (default `data/exports`,
relative to `.env`). All worker replicas must mount the **same** directory at the
same path. Artifacts are named by job UUID, written with mode `0600` through a
partial file, synced, then renamed atomically. The directory is not served over
HTTP. Deliver an artifact only through an authorized application/file workflow.
Downloaded copies are outside the service's ability to revoke or expire.

Complete exports expire after seven days; partial files are cleaned on retry or
abandoned-job expiry. Deletion invalidates all export artifacts in the affected
scope, including partial files and pending requests. Job state and artifact names
are persisted; never clear the ledger to “fix” a retry.

Back up `neksora_lifecycle.tombstones` and jobs independently of analytics exports.
Retain the newest deletion markers when restoring an older ClickHouse/broker
backup. Restore policy first, keep ingestion/worker stopped until policy is ready,
then replay only through the guarded tools. Restoring an old PostgreSQL snapshot
that loses newer deletion markers cannot preserve newer deletion decisions.
Do not expire markers just because their events have reached TTL.

## Migration discipline

The runner hashes exact SQL file bytes before executing new statements and rejects
changed or missing applied migrations. It records each successful statement in
`schema_migrations`; repeat invocations skip completed steps. Because ClickHouse
DDL is not transactional, migration statements must be idempotent in case execution
succeeds but checkpointing fails. Current migrations meet that requirement.

The admin runner holds a PostgreSQL advisory transaction lock while migrating.
Do not run raw/manual migration SQL concurrently. On first adoption of the ledger,
existing idempotent schema definitions are executed once and checkpointed. Subsequent
runs validate checksums. Do not edit an applied file; add a new version. A failed
statement remains pending; correct its environment/permissions and retry rather
than deleting checkpoint history.

The initial lifecycle policy is fixed at 90/30/7 days. A retention change requires
a new ClickHouse migration and the matching shared policy change, with expiry and
replay regression tests. TTL physical cleanup is asynchronous during normal merges;
`events`, analytics and session views exclude expired rows immediately. Session and
identity views derive from retained events, so deletion/expiry do not leave stale
materialized aggregates. Existing ingestion GeoIP enrichment and SDK dimensions
are preserved throughout processing.

## Verification evidence

`npm run check` covers syntax, SDK/type checks, browser regressions, shared
contracts, Go vet/race checks and the repository's application checks.
`npm run test:integration` provisions disposable PostgreSQL, JetStream and
verified-TLS ClickHouse instances, then tests:

- Concurrent-batch browser delivery with exact context/property/identity comparison.
- Immediate logical expiry and physical ClickHouse TTL removal.
- Export creation, permissions, invalidation and seven-day expiry.
- Durable user/visitor suppression, pre-login alias deletion and late identity links.
- Policy outages and serialization of writes with lifecycle operations.
- Mixed source/DLQ redaction preserving unrelated events.
- Replaying an old saved envelope without restoring deleted or expired events.
- Acknowledgment-gap protection and complete reclamation of processed source data.
- Migration repetition, checksum drift rejection and SQL statement splitting.
- Actual SDK/HTTP suppression and administrative export/deletion jobs.

Lifecycle mutation tests are restricted to the disposable `neksora_ci` PostgreSQL
database. They do not delete cloud project data. The opt-in live storefront test
creates synthetic analytics events and a demo checkout; no payment is collected.
