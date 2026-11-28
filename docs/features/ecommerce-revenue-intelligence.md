# F07 — Ecommerce and revenue intelligence

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; browser ecommerce validation exists, but orders and financial reports do not.  
**Delivery stage:** Integrations; advanced attribution later.  
**Roadmap tasks:** 41–42, 55.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.7**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Shopify integration and generic order ingestion API.
- [ ] Revenue, average order value, repeat purchase rate and refund reporting.
- [ ] Customer lifetime value and cohort revenue.
- [ ] Product-level performance and cart abandonment analysis.
- [ ] Marketing attribution across available customer touchpoints.
- [ ] Optional advertising spend ingestion for ROAS and CAC reporting.
- [ ] First-touch and last-touch attribution initially; additional models later.
- [ ] Reconciliation of orders, refunds and currencies with source systems.

## Dependencies

- [Event Ingestion Processing](event-ingestion-processing.md)
- [Identity Customer 360](identity-customer-360.md)
- [Integrations Audience Activation](integrations-audience-activation.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `packages/sdk-web/src/ecommerce.ts`
- `services/backend/internal/analytics/ (planned)`
- `services/worker/internal/connectors/ (planned)`
- `apps/dashboard/src/features/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Choose Shopify/generic orders for ecommerce or a documented SaaS billing equivalent.
2. Normalize orders, refunds, currencies, source precedence, and transaction deduplication.
3. Build revenue, product/cart/cohort reports and first/last-touch attribution; add spend and advanced models later.

## Acceptance criteria

- [ ] Browser/server copies of one purchase count once.
- [ ] Partial refunds, updates, retries, and currencies reconcile with representative source records.
- [ ] Historical value is distinguished from predicted value; attribution states windows and missing-source limitations.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
