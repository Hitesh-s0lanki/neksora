# Event ingestion

Go HTTP collector compatible with `packages/sdk-web`. PostgreSQL holds project
configuration and hashed public collection keys. NATS **JetStream** holds event
batches. Core NATS publication without persistence is not used.

```text
SDK → POST /v1/batch → project/privacy/limit checks → JetStream publish acknowledgment
                         ↓ PostgreSQL                   ↓
                                                   Go worker → ClickHouse
```

The [worker](../worker/README.md) consumes accepted envelopes and writes ClickHouse.
An accepted event is buffered first and becomes queryable after worker processing. NATS is the initial broker adapter; another provider can
implement the collector's `Publisher` interface when needed.

## Setup

Use Go 1.26+ and Docker Compose. Commands below run from the repository root.
Copy `.env.example` to `.env` only if `.env` does not already exist; configure the
database URLs. `.env` is ignored by Git and should have file permissions `0600`.
The supplied Neon database can serve test and initial production projects;
create distinct project keys using the appropriate environment. Automated live
database tests use disposable schemas and roll back their transactions.

The service explicitly loads the root `.env`; existing environment variables
take precedence. `--env` can select another file. Runtime uses `DATABASE_URL`
with a bounded pool and no server-side prepared-statement cache. Migrations use
`DATABASE_URL_UNPOOLED` when provided. Credentials and driver connection errors
are not logged.

```sh
npm run ingestion:db-check
npm run ingestion:migrate
docker compose -f infra/compose/ingestion.yml up -d
npm run ingestion:broker-init
npm run ingestion:provision -- --name "Local website" --environment test --origins http://127.0.0.1:3000
npm run ingestion:start
```

If `NEKSORA_TEST_PROJECT_KEY` and `NEKSORA_TEST_PROJECT_ID` already exist in your
local `.env`, reuse that project and skip the provisioning command above.

Provisioning prints the new public `project_key` once; only its SHA-256 hash is
stored. An organization is created unless `--organization UUID` is supplied.
Use a separate production project with `--environment production` and exact
HTTPS website origins. `--allow-identified` permits unverified client identity
claims, which must never authorize customer identity merges or privileged access.
Default collection is anonymous-only. No privileged server ingestion is provided.

Configure the SDK with the printed key and
`endpoint: 'http://127.0.0.1:8080/v1/batch'` for localhost development. The
live demo (`npm run demo`) uses the hosted script, the sample project key from
`.env`, and this ingestion endpoint. `npm run demo:memory` retains the isolated
memory-only receiver for SDK testing. A production website needs a publicly reachable HTTPS collector URL.

```sh
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
go -C services/ingestion run ./cmd/admin --action revoke --project PROJECT_UUID
```

Migrations are additive, ordered by filename, transactionally applied under an
advisory lock, and checksum-checked on subsequent runs. They create only the
`neksora_ingestion` schema. Do not edit an applied migration; add the next file.
There is no automatic destructive rollback command.

## HTTP contract

`POST /v1/batch` accepts the SDK's existing batch payload. It requires JSON, a
valid public key, and a registered `Origin` matching that specific project.
Preflight `OPTIONS` requires an origin registered to an enabled project with an
active key. Origins must be exact (scheme, host, optional port, no trailing slash).
Origin checking limits browser access; it does not authenticate the sender or
prevent forged events using a known public key. Non-browser clients require a
future separate authenticated API.

Default limits:

- 512 KiB request body, 100 events per batch, 64 in-flight collection requests.
- 6,000 events/minute/project, shared across replicas through PostgreSQL; set
  `--events-per-minute` when provisioning. Fixed minute windows permit boundary
  bursts. Attempts reserved before a broker failure count toward this limit.
- Schema version 1; UUID event IDs unique within a batch; event names at most
  200 bytes; timestamps within 7 days behind / 5 minutes ahead of server time.
- Properties and context each at most 16 KiB; at most 100 top-level properties,
  128-byte property keys, bounded nesting and arrays. Known sensitive field
  names are rejected recursively unless their value is the SDK's exact
  `[REDACTED]` sentinel. Actual sensitive values remain rejected. This is not comprehensive PII detection;
  configure collectors to avoid personal data and sensitive URL contents.
- Explicit `consent.analytics: true` required. This is a client assertion, not
  independent evidence of permission. Anonymous events cannot carry persistent
  identity fields or identify/group operations.

| Response | Meaning |
| --- | --- |
| 202 | Entire batch acknowledged by the configured persistent stream |
| 400 | Invalid JSON, event schema, privacy fields, or timestamp |
| 401 | Unknown, revoked, or disabled collection key |
| 403 | Origin or project collection policy rejects the request |
| 413 / 415 | Request too large / unsupported media type or encoding |
| 429 | Project rate limit; `Retry-After: 60` |
| 503 | Overload, database, or broker failure; `Retry-After: 5` |

No partial batch acceptance. One validated SDK batch becomes one versioned broker
envelope containing server-resolved organization, project, environment, and receipt
time, without the public key. Invalid batches publish nothing. No 2xx is returned
unless JetStream acknowledges publication. A timeout can have an uncertain outcome;
retry with unchanged event IDs. A stable project+sorted-event-ID message ID reduces
whole-batch duplicates for 10 minutes. IDs identify immutable events; changing a
payload while reusing its IDs is unsupported. Workers must still deduplicate by
project/event ID across arbitrary batch regrouping, retries, and replay.

## Broker storage and operations

`broker-init` explicitly creates the stream; HTTP startup never changes stream
settings. The initial stream uses file storage, a 1 GiB capacity, no age expiry,
and `DiscardNew`: a full stream rejects new publishes rather than silently
evicting accepted backlog. Provisioning is idempotent only when the existing
stream matches the requested settings; incompatible configurations fail.

Local Compose uses one NATS node with a named disk volume and a loopback-only
port. This is a development configuration, not highly available production
hosting. Production needs authenticated TLS, restricted publishing/consuming
permissions, durable disks, deliberate replication (`NATS_REPLICAS`), backup and
recovery procedures, and capacity monitoring. Do not remove the volume while it
contains unprocessed events. Default local connections have no credentials.

The worker uses a durable explicit-ack pull consumer, database-write-before-ack
behavior, retry/dead-letter handling, and automatic cleanup of its contiguous
acknowledged prefix. Unprocessed backlog remains protected. Ingestion and worker
writes consult durable deletion markers; unavailable lifecycle policy rejects
collection with a retryable response. Suppressed events are reported explicitly
and are not forwarded. See [pipeline operations](../../docs/pipeline-operations.md)
for retention, administrative export/deletion jobs, replay and recovery procedures.
Stream readiness checks availability and safe retention settings, not downstream
analytics freshness. Production deployment and monitoring remain necessary.

`/healthz` is process health; `/readyz` checks schema access and stream availability.
Structured logs expose accepted project/event counts and rejected response codes;
aggregate process counters are logged every 30 seconds. Payloads, public keys,
and database URLs are excluded. Edge/IP abuse protection, monthly usage quotas,
metrics export, and production alerts remain deployment work.

## Verification

```sh
npm run ingestion:check
INGESTION_DATABASE_TEST=1 go -C services/ingestion test ./internal/collection -run TestPostgresIntegration -v
```

Normal tests need neither Docker nor database credentials. They cover whole-batch
rejection, privacy rules, project scope, quotas, CORS, overload, broker errors,
broker retry deduplication, full-stream rejection, and file-backed broker restart
recovery using an isolated embedded NATS server. The opt-in PostgreSQL test creates
a disposable schema in a rolled-back transaction and checks migrations, hashed
keys, scope, rate limits, and revocation against the configured database.

API reference dependencies: [pgx pool](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool),
[JetStream](https://docs.nats.io/concepts/jetstream), and
[Go JetStream client](https://pkg.go.dev/github.com/nats-io/nats.go/jetstream).

## Dashboard diagnostics

Migration `005_collection_diagnostics.sql` adds one bounded operational row per
project/environment. Once a key resolves, the collector records broker-acknowledged
submission counts and server-owned project rejection codes. At most 200 IDs from
the latest accepted batch support event lookup for 24 hours. No event contents,
identities, raw error messages, collection keys, or IPs are stored there. Counters
include retries. Unknown keys and malformed unscoped requests cannot be attributed.

This telemetry is best effort after publish acknowledgement; diagnostics failures
never change a durable accepted response into a failed delivery. The dashboard can
compare receipt evidence with ClickHouse availability via its authorized status API.
Apply PostgreSQL migrations before restarting the collector and backend; grant the
ingestion runtime role INSERT/UPDATE on `collection_diagnostics` and the backend
role SELECT. Diagnostics do not replace JetStream as the durable event queue.

## Authenticated Node collection

`POST /v1/server/batch` accepts server SDK batches using an expiring, scoped
`Authorization: Bearer sk_...` credential. This endpoint does not accept public
browser keys, browser origins, tenant IDs or a project key in its body. Server
credentials are hash-only in PostgreSQL, project/environment scoped and revocable.
Server events may omit page URLs. Explicit visitor IP is enriched and removed
before queue publication; server machine context is never assumed to be visitor
context. See [Node SDK delivery](../../docs/node-sdk.md) for migrations, worker-first
rollout, credential provisioning, examples and npm publication requirements.

## Profile email policy

Apply PostgreSQL migration `007_customer_identity.sql` before this release.
Identified collection and profile email are separate project permissions, with
email disabled by default. Configure `--action email-policy --project PROJECT_UUID
--environment test --allow-user-email=true` after enabling identified collection,
or use project settings. Only a validated top-level identify email/removal is
permitted; nested/custom event emails cannot bypass the shared contract. Ingestion
adds trusted envelope permission metadata, and the worker rechecks current policy
before writes. See [user tracking](../../implementation.md).
