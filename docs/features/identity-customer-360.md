# F04 — Identity resolution and Customer 360

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; SDK identify/group operations do not implement a production identity graph.  
**Delivery stage:** Customer intelligence.  
**Roadmap tasks:** 35–36, 42.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.4**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Unified customer profile with a stable internal customer ID.
- [ ] Link consented anonymous activity to a known customer after identification where permitted.
- [ ] Deterministic identity matching using verified account IDs, CRM IDs or other authorized identifiers.
- [ ] Cross-device and cross-channel activity consolidation.
- [ ] Identity merge history, conflict resolution and controlled profile splitting.
- [ ] Customer attributes, tags, consent state and account associations.
- [ ] Complete chronological customer event timeline.
- [ ] Purchase history, order count, last activity and lifetime value.
- [ ] First-touch and last-touch attribution.
- [ ] Customer lifecycle stages: new, active, repeat, at risk and churned.
- [ ] B2B account-level profiles and user-to-company associations.
- [ ] Profile search, filtering and export with access control.

Example: A visitor discovers a store through Google Ads, browses on mobile, signs in, returns on a laptop and purchases. The platform can link eligible events to the same profile after verified identification, rather than treating every visit independently. Do not use covert fingerprinting to bridge identities.

## Dependencies

- [Event Ingestion Processing](event-ingestion-processing.md)
- [Platform Administration](platform-administration.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/backend/internal/identity/ (planned)`
- `services/backend/internal/customers/ (planned)`
- `services/worker/internal/profiles/ (planned)`
- `databases/postgres/migrations/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Define verified identity sources, consent eligibility, matching rules, and conflicts.
2. Implement deterministic mappings, merge history, controlled corrections/splitting, and account associations.
3. Build profile search, attributes, timelines, lifecycle, and reconciled purchase summaries.

## Acceptance criteria

- [ ] Browser user IDs alone cannot authorize profile merges.
- [ ] Cross-device associations stay within verified consent and tenant boundaries; anonymous mode creates no persistent profile.
- [ ] Identity changes are auditable and deletion prevents retry-driven recreation.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
