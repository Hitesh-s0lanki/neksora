# Initial event pipeline validation

Date: 28 November 2026 (Asia/Kolkata).

Scope: the implemented SDK, sample storefront, ingestion API, PostgreSQL project
configuration, NATS JetStream, worker, and ClickHouse. This is the functional
pipeline milestone, not a claim that every decision in the roadmap's separate
“Phase 1” or every production release requirement is complete.

## Result

Functional checks pass. An SDK issue was found and fixed locally: scheduled
delivery called `flush()`, which captured engagement, created another queued
event, and could perpetuate the delivery timer. The callback now drains the queue
without creating engagement events. Explicit flush, page transitions, and the
engagement timer retain their behavior. A deterministic regression test verifies
that automatic delivery leaves an empty queue without another scheduled flush.

**Hosted fix pending:** the public Cloudflare tracker still contains the previous
bundle. Its content does not match the rebuilt local tracker. Deploy the rebuilt
script and repeat hosted verification before calling the hosted version fixed.
The passing hosted end-to-end test verifies transport, not an unpublished fix.

## Evidence

| Check | Result |
| --- | --- |
| `npm run check` | Passed after the fix: syntax, TypeScript, 47 SDK unit tests, browser regressions, shared contracts, Go vet and race-enabled tests |
| Browser UI | Passed: automatic collection, normal commerce flow, isolated opt-out regression, form-value privacy, and 320–1440px layouts |
| `npm run test:live:running` | Passed against actual hosted script and running services; automatic page views and commerce events reached ClickHouse |
| PostgreSQL integration | Passed: disposable schema/rolled-back fixtures; migrations, scope, hashed keys, revocation, rate limits |
| ClickHouse integration | Passed: disposable database; repeatable initial DDL, retry/regrouped delivery, immediate deduplicated counts, project separation |
| Broker-to-ClickHouse integration | Passed: delivery, writes, source acknowledgment, repeated-event deduplication |
| Broker/processor failures | Passed: restart persistence, full-stream rejection, delayed retries, dead-letter routing/outage, write-before-ack, and acknowledgment loss |
| Live rejection checks | Passed: malformed JSON 400, unknown key 401, denied origin 403, disabled collection 400, anonymous identity 400, unsupported media 415, oversized body 413 |
| Live preflight/readiness | Passed: registered origin OPTIONS 204, ingestion readiness 200, worker dependencies ready |
| Ingestion configuration | Passed: defaults, environment precedence, invalid values, pooler settings, credential-safe errors |

Reproduce the cloud checks:

```sh
INGESTION_DATABASE_TEST=1 go -C services/ingestion test -race ./internal/collection -run TestPostgresIntegration -count=1 -v
WORKER_CLICKHOUSE_TEST=1 go -C services/worker test -race ./internal/storage ./internal/queue -run 'TestClickHouseIntegration|TestBrokerClickHouseIntegration' -count=1 -v
npm run test:live:running
```

`test:live:running` reuses the storefront already running on port 3000 and leaves
it running. `test:live` starts/stops its own storefront and requires that port free.
Both write sample events and a demo order; no payment is collected. Cloud tests
remove only their uniquely named test databases.

## Remaining release work

- Deploy the rebuilt tracker and rerun hosted/idle-delivery verification.
- Set traffic targets and benchmark capacity; functional tests are not load tests.
- Complete production permissions, TLS hosting, alerts, backup automation and
  restore exercises before external onboarding.
- Command startup/shutdown and administrative migration paths have less automated
  coverage than collection/processing. Credentialed cloud tests remain opt-in;
  CI now requires disposable PostgreSQL/ClickHouse database tests and the full
  browser-to-database pipeline via `npm run test:integration`.

The results establish behavior under the tested conditions, not an assurance that
the application has no possible errors.

## 29 November follow-up

[Pipeline operations and lifecycle](pipeline-operations.md) now implements processed
source cleanup, bounded dead-letter/event/export retention, durable export/deletion
jobs, replay suppression, session derivation and ClickHouse migration checkpoints.
The live verifier now waits for all required events across concurrent batches and
scopes readback to its test visit. Updated isolated integration tests cover physical
TTL cleanup, policy outages, alias deletion, mixed-batch redaction, replay protection
and actual SDK/HTTP suppression. Production deployment and recovery operations
above remain distinct release work.
