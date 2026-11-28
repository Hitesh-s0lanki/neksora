# Ingestion architecture

The collector is implemented under `services/ingestion`, with the analytics
worker under `services/worker` and shared Go contracts under `packages/contracts`.
ClickHouse event storage is implemented; public production deployment is future work.

## Current path

```text
Browser SDK
  → Go ingestion: validate public key, origin, batch, privacy mode, project quota
  → NATS JetStream: persist one complete versioned batch envelope
  → HTTP 202 after publish acknowledgment
```

PostgreSQL is the operational configuration store, not the event queue. The
initial Pub/Sub implementation is NATS JetStream, replacing the earlier proposed
PostgreSQL-backed queue. No dual write of event payloads to PostgreSQL is needed.
The publisher interface permits another broker adapter later.

Project ownership, environment, and collection policy are resolved from hashed
collection keys in PostgreSQL. Client-supplied identity is unverified and cannot
authorize access or profile merging. CORS is an origin policy, not sender
authentication. Rate counters are atomically shared through PostgreSQL.

One SDK batch becomes one broker message to preserve whole-batch acceptance.
Broker errors return retryable failures. A timed-out publication may still have
succeeded; the client retries stable event IDs. JetStream reduces identical-batch
duplicates for ten minutes, but this is not an end-to-end exactly-once guarantee.

The stream rejects new data when full and does not expire or evict old messages
by age/count. It requires capacity monitoring and a deliberate processed-message
retention policy once consumers exist. Local single-node disk storage survives
process restarts but is not highly available or protection against disk loss.

## Processing path

Workers share a durable explicit-ack pull consumer, validate the internal envelope,
write synchronous ClickHouse batches, and acknowledge only after successful writes.
`ReplacingMergeTree` and the `events` view using `FINAL` provide immediate
deduplicated analytics by organization/project/event ID. A crash after writing and
before acknowledgment can repeat processing without inflating counts through that
view. Native inserts also carry stable envelope deduplication tokens.

Transient write failures retry with a delay. After the configured attempt limit,
or for malformed envelopes, the worker publishes the original payload to a
file-backed dead-letter stream before acknowledging the source. Source delivery
remains unlimited so dead-letter outages remain retryable. Acknowledged source
messages remain retained under limits retention; monitored cleanup is still needed.
Enrichment, governed retention/deletion, dead-letter replay tooling, and production
monitoring remain future work. Independent consumers need independent durable subscriptions.

The supplied database is used for test and initial production as requested.
Projects use explicit `test`/`production` environments and separate keys. Live
automated tests use disposable schemas inside rolled-back transactions.

See [service documentation](../services/ingestion/README.md) for commands, limits,
error behavior, operations, trust boundaries, and remaining deployment work.
See [worker documentation](../services/worker/README.md) for ClickHouse setup,
deduplication, acknowledgment ordering, retries, shutdown, and integration tests.
