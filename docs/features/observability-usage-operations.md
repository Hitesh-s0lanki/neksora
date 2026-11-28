# F15 — Observability, usage, and operations

[Feature index](README.md) · [Build roadmap](../build-roadmap.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; apply progressively as services are introduced.  
**Delivery stage:** All phases.  
**Roadmap tasks:** 02, 15, 21–23, 29, 43; ongoing observability/performance/usage gates.  
**Last updated:** 27 November 2026.

## Purpose and scope

This operational capability accompanies product implementation and must not be postponed until all feature work is finished.

- [ ] Structured logs, correlation, useful traces, and metrics without sensitive payloads.
- [ ] Accepted/rejected volume, queue depth/age, processing lag, dead letters, retry counts, query latency, and freshness.
- [ ] Project usage, quota consumption, AI/replay costs, operational dashboards, actionable alerts, and runbooks.

## Dependencies

- [Privacy, security, and governance](privacy-security-governance.md).
- [Ingestion and processing](event-ingestion-processing.md): instrument and deploy each component as it appears.
- [Platform administration](platform-administration.md): use tenant permissions for customer-facing operational information.

## Implementation locations

- `infra/observability/` (planned)
- `services/ingestion/` (planned)
- `services/worker/` (planned)
- `services/backend/` (planned)
- `apps/dashboard/src/features/` (planned)

## Implementation sequence

1. Instrument collection and processing with the first service.
2. Define actionable alert thresholds and ownership from measured targets.
3. Benchmark capacity/recovery/cost and expose tenant-scoped health/usage.

## Acceptance criteria

- [ ] Stalled workers, unavailable databases, and growing dead-letter queues generate actionable signals.
- [ ] Project owners see only their own usage/health and accounting semantics are explicit.
- [ ] Load reports include throughput, latency percentiles, freshness, resources, and recovery; telemetry excludes secrets.
