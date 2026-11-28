# F05 — Audience segmentation

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned.  
**Delivery stage:** Customer intelligence; advanced comparisons later.  
**Roadmap tasks:** 39, 43, 50.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.5**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Visual rule builder using event history, customer attributes and calculated metrics.
- [ ] Static and continuously updated segments.
- [ ] Behavioral, demographic (where lawfully provided), acquisition and lifecycle segments.
- [ ] RFM segmentation: recency, frequency and monetary value.
- [ ] Nested AND/OR conditions, exclusions and time windows.
- [ ] Segment preview, size estimation and membership history.
- [ ] Segment overlap and comparison reports.
- [ ] Saved reusable segments for analytics, workflows and destinations.
- [ ] Example: customers who visited at least five times, added a product to cart in the past seven days and have not purchased since adding it.

## Dependencies

- [Identity Customer 360](identity-customer-360.md)
- [Web Product Analytics](web-product-analytics.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/backend/internal/segments/ (planned)`
- `services/worker/internal/segments/ (planned)`
- `apps/dashboard/src/features/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Define versioned attribute/event rules with AND/OR, exclusions, counts, and windows.
2. Build rule editing, bounded previews, static membership, and scheduled dynamic refresh.
3. Add membership history, lifecycle/RFM rules, comparisons, and downstream reuse.

## Acceptance criteria

- [ ] Example rules yield expected members at time-window and exclusion boundaries.
- [ ] Preview and refresh share semantics and expose version/freshness.
- [ ] Deleted/ineligible customers cannot be activated through stale membership.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
