# F01 — Data collection and tracking SDK

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Partial: browser SDK and local demo implemented; production delivery, durable offline buffering, schema registry, server and mobile collection remain planned.  
**Delivery stage:** Foundation.  
**Roadmap tasks:** 04–05, 13, 16, 28, 40.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.1**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] JavaScript tracking SDK with asynchronous, lightweight loading.
- [ ] Automatic page views, route changes for SPAs, referrers and UTM attribution.
- [ ] Custom events with typed properties and configurable event schemas.
- [ ] Click, scroll, outbound link, form submission and download tracking (opt-in where required).
- [ ] Ecommerce events: product viewed, added to cart, checkout started, purchase and refund.
- [ ] Browser, OS, device type, language and coarse geographic enrichment.
- [ ] Anonymous visitor IDs in identified-analytics mode, subject to consent.
- [ ] `identify`, `track`, `page`, `group` and `reset` SDK operations.
- [ ] Server-side event ingestion API and future mobile SDKs.
- [ ] Client batching, retry, offline buffering and duplicate-event protection.
- [ ] Consent-management integration and opt-out support.
- [ ] Configurable property allowlists and sensitive-data redaction.
- [ ] Live event debugger and installation verification.

## Current SDK collection default

Collection is enabled when `consent` is omitted, in both privacy modes. Explicit `consent: 'pending'` pauses without touching stored identity; `false` disables collection and clears identity. Opt-out, DNT, GPC, redaction, and mode restrictions remain enforced. The host application must reapply its collection preference on every load; no consent decision is persisted by the SDK. A client collection flag is not verified proof of visitor permission.

## Dependencies

- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `packages/sdk-web/`
- `packages/contracts/ (planned)`
- `examples/website-tracking/`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Align SDK events with the canonical shared contract and stable retry IDs.
2. Connect production delivery and installation verification; document bounded in-memory buffering.
3. Design durable offline storage and future server/mobile clients separately with equivalent consent and redaction rules.

## Acceptance criteria

- [ ] Pending/denied consent produces no new collected events; explicit denial clears stored identity/session state as documented.
- [ ] SPA navigation, collectors, privacy modes, SDK size, and browser overhead are verified on representative pages.
- [ ] Retried batches retain event IDs and do not inflate analytics.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
