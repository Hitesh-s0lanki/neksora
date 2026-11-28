# F06 — Session recordings and behavioral insights

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Deferred; ordinary SDK event measurement is not session replay.  
**Delivery stage:** Expansion.  
**Roadmap tasks:** 54.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.6**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Optional session replay with explicit configuration and applicable consent.
- [ ] Mask all input fields and sensitive content by default.
- [ ] Click and scroll heatmaps.
- [ ] Rage-click, dead-click and navigation-friction detection.
- [ ] Filter recordings by funnel step, segment or error event.
- [ ] Link recordings to relevant customer journeys where authorized.
- [ ] Sampling, short configurable retention and restricted replay access.
- [ ] Disable replay on sensitive pages such as payment or authentication forms.

## Dependencies

- [Event Ingestion Processing](event-ingestion-processing.md)
- [Web Product Analytics](web-product-analytics.md)
- [Privacy Security Governance](privacy-security-governance.md)
- [Deployment Recovery](deployment-recovery.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `packages/sdk-web/ (replay extension planned)`
- `services/worker/ (replay modules planned)`
- `apps/dashboard/src/features/ (planned)`
- `infra/deployment/ (object storage planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Validate demand and design capture/storage, consent, sampling, and short retention.
2. Implement masking and sensitive-page exclusion before upload.
3. Add restricted playback, heatmaps, friction signals, and authorized journey filters; measure storage/browser cost.

## Acceptance criteria

- [ ] Sensitive inputs/content are masked before transmission and excluded payment/authentication pages produce no recording.
- [ ] Retention, deletion, consent withdrawal, and access audits cover recordings and derived artifacts.
- [ ] Anonymous mode disables profile-based replay; capture does not create covert identity links.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
