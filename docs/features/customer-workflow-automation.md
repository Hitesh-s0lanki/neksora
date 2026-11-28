# F10 — Visual customer automation engine

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Deferred until reliable jobs and an activation destination exist.  
**Delivery stage:** Expansion.  
**Roadmap tasks:** 50–52.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.10**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Drag-and-drop workflow builder.
- [ ] Event triggers, segment entry/exit triggers and scheduled triggers.
- [ ] Conditional branches, wait steps and time windows.
- [ ] Actions: email, webhook, CRM update, internal notification and audience sync.
- [ ] Workflow templates for cart recovery, onboarding, reactivation and churn prevention.
- [ ] Test mode, execution history and per-customer workflow state.
- [ ] Retries, idempotency, failure handling and manual cancellation.
- [ ] Frequency caps, suppression lists, consent checks and unsubscribe enforcement.
- [ ] Approval steps for consequential or high-volume actions.

Example workflow:

```mermaid
flowchart TD
    A[Cart added] --> B[Wait 30 minutes]
    B --> C{Purchase completed?}
    C -->|Yes| D[End workflow]
    C -->|No| E{Eligible and consented?}
    E -->|Yes| F[Send recovery email]
    E -->|No| D
```

## Dependencies

- [Audience Segmentation](audience-segmentation.md)
- [Integrations Audience Activation](integrations-audience-activation.md)
- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `services/backend/ (workflow modules planned)`
- `services/worker/ (workflow modules planned)`
- `databases/postgres/migrations/ (planned)`
- `apps/dashboard/src/features/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Build versioned definitions and durable execution state before the visual builder.
2. Add event/segment/scheduled triggers, waits, branches, retries, cancellation, history, and test mode.
3. Recheck consent, suppression, frequency caps, and approvals at action time; then add visual editing/templates.

## Acceptance criteria

- [ ] Restart recovery preserves waits and intended actions are not duplicated.
- [ ] Cancellation and consent withdrawal stop pending actions under documented race semantics.
- [ ] History explains decisions/approvals/failures; uncertain provider outcomes are reconciled or surfaced.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
