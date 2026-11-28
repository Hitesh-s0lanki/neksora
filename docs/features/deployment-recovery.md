# F16 — Deployment, backups, and recovery

[Feature index](README.md) · [Build roadmap](../build-roadmap.md)

**Product:** neksora. — Next-generation customer intelligence  

**Status:** Planned; apply progressively as services are introduced.  
**Delivery stage:** Local foundation; production gate before external onboarding.  
**Roadmap tasks:** 06–08, 23; ongoing CI/deployment/recovery gates.  
**Last updated:** 27 November 2026.

## Purpose and scope

This operational capability accompanies product implementation and must not be postponed until all feature work is finished.

- [ ] Persistent local databases, migrations, service containers, and documented configuration.
- [ ] CI, staging, reproducible builds, deploy/rollback procedures, and migration ordering.
- [ ] Protected secrets, transport security, backups, tested restores, backup expiry, capacity, availability, and recovery objectives.

## Dependencies

- [Privacy, security, and governance](privacy-security-governance.md).
- [Ingestion and processing](event-ingestion-processing.md): instrument and deploy each component as it appears.
- [Platform administration](platform-administration.md): use tenant permissions for customer-facing operational information.

## Implementation locations

- `infra/compose/` (planned)
- `infra/docker/` (planned)
- `infra/deployment/` (planned)
- `.github/workflows/` (planned)
- `docs/runbooks/` (planned)
- `tests/integration/` (planned)
- `tests/load/` (planned)

## Implementation sequence

1. Create a repeatable local environment and appropriate automated checks.
2. Add deployable images, staging, safe configuration, and release acceptance flows.
3. Exercise restores, migration compatibility, rollback, and outage runbooks; choose topology from benchmarks.

## Acceptance criteria

- [ ] A clean environment starts using documented commands without committed secrets.
- [ ] Staging passes installation-to-report acceptance before release.
- [ ] A restore drill yields a usable project with measured recovery time/data-loss bounds; single-VM deployment is not represented as highly available.
