# F13 — Platform administration and developer experience

[Feature index](README.md) · [Build roadmap](../build-roadmap.md) · [Product requirements](../idea.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; local workspace tooling and SDK examples exist.  
**Delivery stage:** Foundation; billing before paid launch.  
**Roadmap tasks:** 04, 06, 09, 24–28, 49; ongoing usage/billing gate.  
**Last updated:** 27 November 2026.

## Purpose and scope

This specification owns product catalog section **5.13**. The capabilities below define its product scope. Unchecked requirements may have partial browser-side support; the status above distinguishes that from production completion. Use the roadmap for task-level progress.

- [ ] Multi-tenant organizations, workspaces and projects.
- [ ] Role-based access control, team invitations and API key management.
- [ ] Separate development and production environments.
- [ ] Usage dashboards, quotas, billing and plan management.
- [ ] OpenAPI documentation, developer SDKs and integration examples.
- [ ] Event schema registry and tracking plan management.
- [ ] Configurable dashboards, exports and sharing with appropriate access controls.
- [ ] System status, operational metrics and audit trails.

## Dependencies

- [Privacy Security Governance](privacy-security-governance.md)

Dependencies refer to needed capabilities, not completion of every linked specification. Governance applies throughout. Source integrations can precede segmentation; audience destinations require eligible segment membership.

## Implementation locations

- `apps/dashboard/ (planned)`
- `services/backend/internal/auth/ (planned)`
- `services/backend/internal/organizations/ (planned)`
- `services/backend/internal/projects/ (planned)`
- `services/backend/internal/audit/ (planned)`

Planned paths are proposed locations, not existing code. Keep business capabilities as backend/worker modules until separate deployments are justified.

## Implementation sequence

1. Implement login, organizations, invitations, roles, projects, and environments.
2. Add key management, installation onboarding, configuration, and audit records.
3. Publish API/schema/tracking-plan guidance; meter usage early and add billing/quotas/sharing before paid launch.

## Acceptance criteria

- [ ] Users administer only permitted organizations/projects; revoked keys and memberships stop authorizing access.
- [ ] A new user can install the SDK and verify a first event.
- [ ] Usage/billing distinguishes accepted, rejected, duplicate, and processed events; sensitive changes are audited.

## Decisions before implementation

Confirm feature-specific limits, access roles, retention, and delivery targets during the linked roadmap tasks. Record finalized wire schemas and API behavior in shared contracts and architecture documents. Later-stage features remain conditional on demand and prerequisite capabilities; this specification does not fix unvalidated provider choices or capacity estimates.
