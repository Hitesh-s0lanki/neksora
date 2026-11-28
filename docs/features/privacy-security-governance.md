# F14 — Privacy, security and data governance

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Partial: SDK privacy controls exist; production enforcement and lifecycle jobs are planned.  
**Delivery stage:** All phases.  
**Roadmap tasks:** 03–05, 12–15, 25–26, 34–35, 45, 50–54; ongoing release gates.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.14**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Two explicit operating modes: anonymous analytics and consented customer analytics.
- [ ] Anonymous mode must avoid persistent customer identifiers and disable identity resolution, personalized activation and profile-based replay.
- [ ] Consent and purpose controls enforced across collection, storage, querying and activation.
- [ ] Data minimization, redaction and retention controls.
- [ ] Customer data access, export and deletion workflows.
- [ ] Deletion propagation across derived profiles, segments and supported destinations; documented backup expiry.
- [ ] Encryption in transit and at rest, managed secrets and scoped credentials.
- [ ] Tenant isolation, access auditing and least-privilege permissions.
- [ ] No covert fingerprinting, unauthorized identity enrichment or sale of personal data.
- [ ] Support for relevant privacy obligations; obtain jurisdiction-specific legal review before launch rather than claiming automatic compliance.

## Current SDK collection default

Collection is enabled when `consent` is omitted, in both privacy modes. Explicit `consent: 'pending'` pauses without touching stored identity; `false` disables collection and clears identity. Opt-out, DNT, GPC, redaction, and mode restrictions remain enforced. The host application must reapply its collection preference on every load; no consent decision is persisted by the SDK. A client collection flag is not verified proof of visitor permission.

## Dependencies

- Cross-cutting foundation; starts with the first relevant component.

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `packages/sdk-web/src/privacy.ts`
- `services/backend/internal/privacy/ (planned)`
- `services/backend/internal/audit/ (planned)`
- `services/worker/internal/deletion/ (planned)`
- `services/ingestion/internal/validation/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Define anonymous/identified modes and enforce purpose/minimization at every boundary.
2. Apply validation, least privilege, tenant filters, redaction, encryption, and managed secrets from the first service.
3. Complete export/deletion/retention jobs across queues, analytics, profiles, segments, derived data, and supported destinations; document backup expiry.

## Acceptance criteria

- [ ] Anonymous mode creates no persistent customer identity, personalized activation, or profile-based replay.
- [ ] APIs, workers, queries, exports, integrations, and AI tools reject cross-tenant access.
- [ ] Deletion/withdrawal survives retries/replay/backfill; sensitive logs and unverified identity associations are prevented.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
