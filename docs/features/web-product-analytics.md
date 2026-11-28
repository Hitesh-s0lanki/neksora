# F03 — Web and product analytics

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned.  
**Delivery stage:** Foundation, then customer intelligence and expansion.  
**Roadmap tasks:** 29–33, 37–38, 49, 55.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.3**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Real-time active visitors and event stream.
- [ ] Page views, visits, visitors, engagement and bounce rate.
- [ ] Landing pages, exit pages and top content.
- [ ] Traffic sources, campaigns, referrers and UTM reporting.
- [ ] Geographic, browser, device and operating-system breakdowns.
- [ ] Custom goals, conversions and revenue tracking.
- [ ] Custom dashboards, date comparisons and saved reports.
- [ ] Event trends and property-based breakdowns.
- [ ] Conversion funnels with step-level drop-off and time to convert.
- [ ] User journeys and path exploration.
- [ ] Cohort and retention analysis.
- [ ] A/B experiment reporting and feature adoption analytics.
- [ ] Scheduled reports, anomaly alerts and CSV/API exports.

## Dependencies

- [Event Ingestion Processing](event-ingestion-processing.md)
- [Platform Administration](platform-administration.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `apps/dashboard/src/features/ (planned)`
- `services/backend/internal/analytics/ (planned)`
- `databases/clickhouse/migrations/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Define metric semantics, timezone boundaries, freshness, and anonymous-mode limitations.
2. Ship live events, traffic totals, sources/content/devices, and custom goals.
3. Add funnels, journeys, cohorts, retention, then saved reports/alerts/exports and validated advanced reports.

## Acceptance criteria

- [ ] Known datasets match documented session, visitor, conversion, funnel, and retention calculations.
- [ ] Date comparisons, late events, and incomplete periods have explicit behavior.
- [ ] Queries enforce tenant scope, date limits, timeouts, and budgets; UI exposes freshness and failures.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
