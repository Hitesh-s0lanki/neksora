# F11 — Audience activation and integrations

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; start with one validated source.  
**Delivery stage:** Integrations for sources; expansion for destinations.  
**Roadmap tasks:** 40–43, 50, 55.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.11**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Sync eligible audience segments to Meta Ads and Google Ads, subject to destination policies and eligibility.
- [ ] CRM integrations such as HubSpot and Salesforce.
- [ ] Email marketing integrations such as Mailchimp and Klaviyo.
- [ ] Shopify, Stripe and generic commerce/payment integrations.
- [ ] GA4, Google Search Console and advertising reporting connectors where useful.
- [ ] Generic incoming and outgoing webhooks.
- [ ] Scheduled and incremental sync with retries and delivery logs.
- [ ] Membership removal, consent withdrawal propagation and destination reconciliation where supported.
- [ ] Connector permissions, credentials management and sync health monitoring.

## Dependencies

- [Event Ingestion Processing](event-ingestion-processing.md)
- [Platform Administration](platform-administration.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/backend/internal/integrations/ (planned)`
- `services/worker/internal/connectors/ (planned)`
- `services/worker/internal/retries/ (planned)`
- `apps/dashboard/src/features/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Start with one source, protected credentials, webhook verification, and incremental/backfill state.
2. Add rate-limit-aware jobs, replay protection, health, revocation, and reconciliation.
3. After segments exist, add one destination with eligibility, approvals, withdrawal/removal handling; expand providers based on demand.

## Acceptance criteria

- [ ] Duplicate/out-of-order source notifications reconcile correctly.
- [ ] Credentials are scoped/revocable and absent from logs or UI responses.
- [ ] Outbound sync rechecks eligibility and destination policies; failures and uncertain outcomes are recoverable.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
