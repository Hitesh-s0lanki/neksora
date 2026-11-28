# F12 — Native MCP server and AI agents

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned.  
**Delivery stage:** Read-only MVP; governed writes in expansion.  
**Roadmap tasks:** 45, 48, 52–53.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.12**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

Expose governed analytics and activation tools through the Model Context Protocol (MCP).

| Proposed tool               | Purpose                                 | Access            |
| --------------------------- | --------------------------------------- | ----------------- |
| `get_analytics_summary`     | Retrieve project KPIs                   | Read              |
| `get_customer_profile`      | Retrieve an authorized customer profile | Read              |
| `search_customer_events`    | Search permitted event history          | Read              |
| `analyze_conversion_drop`   | Investigate changes in conversions      | Read              |
| `query_segment`             | Preview audience membership             | Read              |
| `predict_customer_churn`    | Retrieve available churn scores         | Read              |
| `create_audience_segment`   | Create an audience definition           | Write             |
| `sync_audience_to_meta`     | Activate an approved eligible audience  | Approval required |
| `trigger_customer_workflow` | Start an approved workflow              | Approval required |

- [ ] Project-scoped authentication and role-based tool permissions.
- [ ] Tenant isolation, audit logs and sensitive-field masking.
- [ ] Read-only default agent permissions.
- [ ] Approval gates and idempotency for external actions.
- [ ] Query cost limits, timeouts and protection against unsafe queries.
- [ ] SDK and API documentation for external agent developers.

## Dependencies

- [Ai Analytics Investigations](ai-analytics-investigations.md)
- [Platform Administration](platform-administration.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/intelligence/src/mcp/ (planned)`
- `services/intelligence/src/tools/ (planned)`
- `services/backend/ (governed operations planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Ship summary/profile/event/search/investigation/segment-preview tools first.
2. Authenticate callers and enforce tenant scope, roles, masking, budgets, timeouts, and audits through backend operations.
3. Expose scores only when available; add writes only after their capabilities and approval controls exist.

## Acceptance criteria

- [ ] Tools independently enforce project and field permissions regardless of agent-provided arguments.
- [ ] Read-only credentials cannot create segments or initiate external actions.
- [ ] Approvals bind the intended action, retries are idempotent, and input/output/error contracts are documented.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
