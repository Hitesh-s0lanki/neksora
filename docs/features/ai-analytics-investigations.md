# F08 — AI analytics assistant and root-cause investigation

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Partially implemented. Scheduled marketing recommendations now run in
the backend and appear in the dashboard; broader conversational investigations
and proactive alerts remain planned. See the
[marketing recommendations implementation](../marketing-recommendations.md).
**Delivery stage:** AI and read-only MCP; scheduled summaries later.  
**Roadmap tasks:** 44–47, 49.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.8**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Natural-language questions over governed analytics data.
- [ ] Generate reports, charts and explanations from questions.
- [ ] Detect statistically meaningful changes in traffic, conversion and revenue.
- [ ] Compare affected segments, devices, campaigns, pages and releases.
- [ ] Correlate changes with available error, deployment and business events.
- [ ] Recommend investigation steps and potential business actions.
- [ ] Attach supporting metrics, query definitions, time ranges and evidence to insights.
- [ ] Distinguish observed correlations from proven causal relationships.
- [ ] Read-only analytics access by default; approve consequential writes separately.
- [ ] Scheduled AI summaries and proactive alerts with configurable thresholds.

Example: Conversion fell by 24% relative to the prior period. The assistant identifies that the decline is concentrated in Android checkout sessions and correlates it with an increase in payment errors. It recommends investigation rather than claiming a proven cause.

## Dependencies

- [Web Product Analytics](web-product-analytics.md)
- [Platform Administration](platform-administration.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

Implemented recommendation pipeline:

- `services/backend/neksora_backend/marketing/`
- `services/backend/neksora_backend/agents/prompts/marketing_*.md`
- `apps/dashboard/components/dashboard/marketing-recommendations.tsx`
- `databases/postgres/migrations/009_marketing_recommendations.sql`
- `infra/cron/marketing.cron`

- `services/intelligence/src/assistant/ (planned)`
- `services/intelligence/src/investigations/ (planned)`
- `services/intelligence/src/tools/ (planned)`
- `services/backend/internal/analytics/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Create the Python service and governed backend tools rather than unrestricted database access.
2. Return metrics with query definitions, filters, time ranges, evidence, and freshness.
3. Add segmented investigations, evaluate accuracy and prompt-injection resistance, then scheduled summaries.

## Acceptance criteria

- [ ] Reported numbers can be reproduced from supporting authorized queries/results.
- [ ] The assistant distinguishes correlations, hypotheses, and established causes.
- [ ] Missing data/tool failures are explicit and tenant/field/query limits cannot be bypassed.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
