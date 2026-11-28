# F02 — Event ingestion and processing

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; the memory-only demo receiver is not production ingestion.  
**Delivery stage:** Foundation.  
**Roadmap tasks:** 07–23, 40, 43.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.2**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Project-scoped ingestion keys, authenticated server-side API and rate limits.
- [ ] Event validation, timestamp normalization and schema versioning.
- [ ] Bot filtering, spam protection and traffic quality classification.
- [ ] Event deduplication using stable event IDs.
- [ ] Sessionization and derived event properties.
- [ ] Enrichment, filtering, transformation and routing rules.
- [ ] Batched analytics database writes and backpressure handling.
- [ ] Dead-letter queue, retry policies and ingestion monitoring.
- [ ] Event replay and backfill where retention and permissions permit.
- [ ] Per-tenant usage limits and ingestion health dashboard.

## Dependencies

- [Data Collection Sdk](data-collection-sdk.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/ingestion/ (planned)`
- `services/worker/ (planned)`
- `databases/postgres/migrations/ (planned)`
- `databases/clickhouse/migrations/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Specify validation, key scope, rate limits, and batch acceptance semantics.
2. Commit to the PostgreSQL queue before success; add worker leases, batches, and ClickHouse deduplication semantics.
3. Add enrichment, sessions, retries, dead letters, and governed replay/backfill; benchmark before adding Kafka.

## Acceptance criteria

- [ ] Acknowledged events survive restarts and become queryable after dependencies recover.
- [ ] Duplicate delivery and crashes between writes do not inflate metrics.
- [ ] Malformed, oversized, revoked-key, and overload requests fail predictably; dead-letter recovery respects deletion.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
