# neksora. — Project Build Roadmap

**Status:** Implementation checklist; planned items are not implemented merely because they appear here.  
**Last updated:** 27 November 2026.  
**Architecture and layout:** [Project structure](project-structure.md).  
**Product requirements:** [Product idea](idea.md).

**Feature specifications:** [Feature list and individual specifications](features/README.md). Use these for capability scope and acceptance criteria; use this roadmap for implementation order and task progress.

## How to use this roadmap

Work through the numbered tasks in order. Each task is an independently reviewable unit of work with a completion criterion. Check a task only after its implementation, relevant verification, and documentation are complete. If a task is too large for one change, split it into smaller checklist items while keeping its dependencies intact.

The sequence is a recommended implementation order, not a requirement to defer security, privacy, testing, or operations until the end. The ongoing requirements below apply from the first relevant component. Create directories when implementation begins rather than creating the entire proposed tree in advance.

## Current starting point

- Browser SDK: implemented in `packages/sdk-web/`, including TypeScript source, build tooling, unit tests, browser integration tests, and documentation. Existing tests still need to be run when relevant changes are made.
- Local demo: implemented in `examples/website-tracking/`. Its development receiver retains only the latest 100 events in memory and provides no durable storage.
- JavaScript workspace and SDK build commands: implemented.
- Production ingestion, worker, databases, backend, dashboard, and intelligence service: planned.
- Unused root Python scaffolding has been removed; future intelligence application code and dependencies belong in `services/intelligence/`.

## Phase 1 — Foundation decisions and contracts

- [ ] **01. Set the first release scope.** Choose SaaS or ecommerce as the initial audience. Define the first user flow: create a project, install the SDK, collect events, and inspect analytics. Record what is deferred.
  - **Done when:** The target audience, first release features, and acceptance flow are documented.
- [ ] **02. Define operating targets.** Record expected daily and peak event volume, maximum event and batch size, retention, acceptable event freshness, availability expectations, and initial hosting budget.
  - **Done when:** Initial measurable targets and assumptions are written down; unvalidated estimates are labeled.
- [ ] **03. Write the technical architecture.** Create `docs/architecture.md` covering service boundaries, data flow, project scope, durability, processing guarantees, failure recovery, and storage ownership. Use PostgreSQL for the initial durable queue.
  - **Done when:** The path from event submission to dashboard results and its failure behavior are explicit.
- [ ] **04. Create shared event contracts.** Add `packages/contracts/` using `packages/sdk-web/src/types.ts` as the starting point. Define canonical wire schemas, versions, required fields, timestamps, limits, examples, and the approach for language bindings. Keep SDK types aligned.
  - **Done when:** Valid and invalid example payloads can be checked consistently against the contract.
- [ ] **05. Define API behavior.** Specify collection requests, browser keys versus server credentials, response codes, batch acceptance/rejection rules, limits, and retry behavior. Keep these compatible with SDK delivery behavior or document the required SDK change.
  - **Done when:** A caller can determine whether to retry and what a successful response guarantees.
- [ ] **06. Establish repository conventions.** Document service commands, configuration, formatting, dependency ownership, and environment variables. Add `.env.example` without secrets. Introduce Go workspace coordination and shared utilities only when useful.
  - **Done when:** A developer has documented commands to configure, build, check, and run each implemented component.

Implementation update (28 November 2026): the initial collector now publishes to NATS JetStream, replacing the PostgreSQL queue proposed below. PostgreSQL stores project configuration, hashed keys, and rate counters. See [current architecture](architecture.md) and [collector setup](../services/ingestion/README.md). The worker and deduplicated ClickHouse event storage are now implemented; see [worker setup](../services/worker/README.md). Legacy queue-specific tasks below need revision for the JetStream implementation; unchecked items are not completion claims.

## Phase 2 — Durable ingestion

- [ ] **07. Create the local database stack.** Add PostgreSQL and ClickHouse configuration under `infra/compose/`, with persistent volumes and health checks.
  - **Done when:** Both databases start locally, retain data across container recreation, and have documented connection settings.
- [ ] **08. Set up migrations.** Add PostgreSQL and ClickHouse migration directories and repeatable commands. Document migration ordering and recovery procedures.
  - **Done when:** A fresh database can be initialized and an existing database upgraded using documented commands.
- [ ] **09. Create initial operational tables.** Add projects, collection keys, environments, and project privacy/settings records in PostgreSQL. Include project ownership and key lifecycle fields.
  - **Done when:** Development projects can be provisioned and collection settings can be resolved by project key.
- [ ] **10. Create the durable queue.** Define accepted event/batch storage, processing status, attempt count, availability time, leases, and failure metadata. Define queue retention and cleanup.
  - **Done when:** Work survives restarts and can be claimed safely by multiple workers without losing abandoned work.
- [ ] **11. Bootstrap ingestion.** Create `services/ingestion/` with configuration, structured logging, health/readiness endpoints, database connections, and graceful shutdown.
  - **Done when:** The service starts from documented configuration and reports unavailable dependencies correctly.
- [ ] **12. Validate collection keys.** Resolve project ownership, active/revoked state, environment, and collection configuration. Keep public browser keys distinct from privileged server credentials.
  - **Done when:** Unknown, revoked, or disabled keys are rejected and accepted events receive server-resolved project/environment scope.
- [ ] **13. Validate events on the server.** Enforce schemas, size limits, timestamps, property limits, redaction, privacy modes, and configured collection rules. Treat browser consent and identity claims as untrusted inputs; enforce what the server can verify and document remaining trust boundaries.
  - **Done when:** Invalid or disallowed data is rejected or sanitized according to the API contract, with useful diagnostics.
- [ ] **14. Implement durable acceptance.** Commit accepted work to PostgreSQL before returning success. Return retryable failures when durable acceptance cannot be confirmed, preserving stable event IDs across resubmission.
  - **Done when:** Every acknowledged event remains available after an ingestion restart, and uncertain outcomes can be retried safely.
- [ ] **15. Add ingestion protection.** Enforce rate limits, project quotas, request timeouts, bounded resource use, overload handling, and browser CORS policy. Do not treat Origin headers as proof of authentication.
  - **Done when:** Oversized, excessive, and overloaded requests fail predictably without exhausting the service.
- [ ] **16. Connect the SDK to ingestion.** Configure the existing demo to exercise the production collection endpoint while retaining clear documentation of the memory-only receiver. Verify consent, delivery, retry, and rejection behavior.
  - **Done when:** Real browser events enter the durable queue through the production ingestion service.

**Milestone:** Accepted events survive an ingestion-service restart.

## Phase 3 — Processing and analytics storage

- [ ] **17. Bootstrap the worker.** Create `services/worker/` with queue claiming, leases, bounded concurrency, configuration, shutdown, and crash recovery.
  - **Done when:** Multiple worker instances can process work and reclaim expired leases safely.
- [ ] **18. Create ClickHouse event storage.** Define project/environment fields, stable event IDs, event and receipt timestamps, properties, partitioning, ordering, and retention policies using expected query patterns.
  - **Done when:** Migrations create usable tables and representative project-scoped queries return the expected data.
- [ ] **19. Implement retry-safe writes.** Batch event writes and choose explicit deduplication semantics. Account for the chosen ClickHouse engine's behavior so retried deliveries do not inflate reported metrics.
  - **Done when:** Repeated processing of the same event IDs produces correct analytics counts.
- [ ] **20. Recover from partial failures.** Define progress tracking when ClickHouse writes succeed but PostgreSQL updates or queue acknowledgements fail. Cover worker crashes between side effects.
  - **Done when:** Failure injection at each boundary results in eventual completion without lost events or inflated results.
- [ ] **21. Add retries and dead-letter handling.** Implement backoff, bounded attempts, failure details, inspection, controlled reprocessing, and cleanup rules.
  - **Done when:** Temporary failures recover and permanently invalid work becomes visible without blocking healthy events.
- [ ] **22. Add enrichment and sessions.** Normalize traffic sources, device attributes, sessions, engagement, and bot classifications. Define handling of late/out-of-order events and the limitations of anonymous mode.
  - **Done when:** Representative event sequences produce documented derived values without creating prohibited persistent identity links.
- [ ] **23. Verify the complete pipeline.** Add cross-service tests for SDK-compatible events, ingestion, queue, worker, and ClickHouse. Cover duplicates, outages, malformed data, and restarts.
  - **Done when:** Accepted events become queryable and the documented recovery guarantees hold under tested failures.

**Milestone:** Reliable event collection and storage work end to end.

## Phase 4 — Backend and analytics dashboard

Implementation update (29 November 2026): `services/backend/` now provides FastAPI
management APIs, single-owner projects/settings, and collection-key lifecycle
APIs. `apps/dashboard/` provides the Next.js management
UI with Clerk authentication. Every signed-in user sees and manages only their own
projects; memberships, invitations, and Clerk Organizations have been removed.
See [setup and verification](../services/backend/README.md).
Live Clerk sign-in verification still requires application keys. Audit records
and analytics reports remain separate work;
the broader unchecked items below retain those requirements.

- [ ] **24. Bootstrap the backend API.** Create `services/backend/` with configuration, authentication integration points, database access, structured errors, pagination, health checks, and API documentation.
  - **Done when:** A documented authenticated endpoint works through the service with consistent errors.
- [ ] **25. Implement accounts and project ownership.** Add login, owner-scoped projects, and project access checks. Add audit records for sensitive operations.
  - **Done when:** A signed-in user can access only their own projects and cross-project reads/writes are denied, including in background jobs.
- [ ] **26. Implement project management.** Add project creation, privacy and collection settings, development/production separation, and key rotation/revocation APIs.
  - **Done when:** An authorized user can manage a project and its changes are enforced by ingestion.
- [ ] **27. Bootstrap the dashboard.** Create `apps/dashboard/` with Next.js/TypeScript, authentication, project selection, navigation, and loading, empty, and error states. Update JavaScript workspaces as needed.
  - **Done when:** A user can sign in and navigate only their own projects.
- [ ] **28. Build installation onboarding.** Generate a project-specific script snippet, explain consent configuration, and show first-event verification. Add the necessary project settings and key-management UI.
  - **Done when:** A new user can create a project, install the SDK on a test site, and confirm receipt.
- [ ] **29. Build the live debugger.** Show accepted versus processed status, timestamps, event details, and collection errors. Mask sensitive fields and bound refresh/query cost.
  - **Done when:** A user can diagnose a submitted event and distinguish queue acceptance from query availability.
- [ ] **30. Define metric semantics.** Document visitors, sessions, page views, engagement, bounce rate, conversions, timezone boundaries, and anonymous-mode limitations.
  - **Done when:** Each displayed metric has an explicit definition and worked example.
- [ ] **31. Build core analytics APIs.** Implement totals, time series, top pages, referrers, campaigns, devices, and geographic breakdowns where supported. Enforce project filters, date limits, and query budgets.
  - **Done when:** Representative datasets produce expected metrics within measured query limits.
- [ ] **32. Build the traffic dashboard.** Add reports, date ranges, comparisons, filters, freshness indicators, and clear empty/error states.
  - **Done when:** A user can inspect their site's traffic and understand the selected period and data freshness.
- [ ] **33. Add custom events and goals.** Support event discovery, property filtering, conversion definitions, and event/conversion trends.
  - **Done when:** A tracked custom event can be configured as a goal and reported accurately.
- [ ] **34. Complete privacy lifecycle controls.** Implement retention, authorized export/deletion jobs, consent-withdrawal behavior where applicable, and deletion protection across queued work, retries, and replay. Document backup expiry.
  - **Done when:** An authorized export/deletion can be tracked to completion and removed data is not recreated by pending work.

**Milestone:** Analytics foundation complete: a customer can install the SDK and reliably inspect website activity with project isolation and privacy controls.

## Phase 5 — Customer intelligence

- [ ] **35. Implement trusted identity association.** Define authorized identity sources, consent eligibility, linking rules, conflict handling, merge history, and controlled correction/splitting. Do not authorize profile merges from a browser-supplied user ID alone.
  - **Done when:** Verified eligible identities link correctly, unsafe associations are rejected, and changes are auditable.
- [ ] **36. Build Customer 360.** Add profiles, permitted attributes, customer search, account associations, event timelines, lifecycle summaries, and identity history.
  - **Done when:** An authorized user can inspect one customer's eligible activity and attributes without crossing project boundaries.
- [ ] **37. Add funnels and journeys.** Define step ordering, conversion windows, exclusions, time-to-convert, and path exploration with bounded queries.
  - **Done when:** Known example journeys produce correct funnel counts, drop-off, and paths.
- [ ] **38. Add cohorts and retention.** Define cohort entry, return activity, intervals, timezone behavior, and incomplete periods.
  - **Done when:** Example cohorts match expected retention calculations and reports identify incomplete periods.
- [ ] **39. Build basic segmentation.** Add attribute/event rules, nested AND/OR conditions, exclusions, time windows, previews, static/dynamic membership, refresh jobs, and history.
  - **Done when:** Saved rules produce expected members and membership updates are reproducible and project-scoped.

## Phase 6 — Server sources and one useful integration

- [ ] **40. Add authenticated server-side ingestion.** Add scoped server credentials, permission checks, examples, idempotency rules, and delivery diagnostics using the durable collection path.
  - **Done when:** An authorized server submits events reliably while browser keys cannot exercise server-only privileges.
- [ ] **41. Build one source integration.** Choose from the initial audience: Shopify or generic order ingestion for ecommerce, or a validated SaaS source. Add secure credentials, webhook verification, backfill/incremental sync, rate-limit handling, retries, and reconciliation.
  - **Done when:** Source records arrive reliably and sync progress/failures are traceable.
- [ ] **42. Build revenue reporting.** For ecommerce, reconcile order IDs, refunds, currencies, repeat purchases, historical customer value, and initial first/last-touch attribution. Avoid double-counting browser/server purchases. For SaaS, define the equivalent billing/revenue source before implementation.
  - **Done when:** Reports reconcile with representative source records, with explicit currency and attribution rules.
- [ ] **43. Add integration health and delivery jobs.** Show sync state, failures, controlled retries, and delivery history. Reuse job capabilities for dynamic segments and document replay/backfill constraints.
  - **Done when:** An operator can identify and recover a failed sync without duplicating business outcomes.

## Phase 7 — AI analytics and read-only MCP

- [ ] **44. Create the intelligence service.** Add `services/intelligence/` with Python dependencies, service configuration, tests, and assistant/tool modules. Move or remove root Python scaffolding unless it has a documented repository-wide purpose.
  - **Done when:** The service runs independently using its own documented dependency/configuration setup.
- [ ] **45. Create governed analytics tools.** Call authorized backend operations with project scope, role checks, masking, timeouts, query budgets, and auditing. Keep analytics access read-only by default.
  - **Done when:** Tool calls obey the same access restrictions as the dashboard and cannot bypass backend controls.
- [ ] **46. Build the analytics assistant.** Answer questions with retrieved metrics, definitions, filters, time ranges, freshness, and supporting evidence. Handle missing or insufficient data explicitly.
  - **Done when:** Representative answers can be checked against their underlying authorized queries and results.
- [ ] **47. Add investigation workflows.** Compare changes by campaign, device, page, segment, and available business/release events. Distinguish observed correlations from proven causes.
  - **Done when:** Investigations produce reproducible comparisons and evidence without unsupported causal claims.
- [ ] **48. Expose read-only MCP tools.** Start with analytics summaries, permitted profiles, event search, segment previews, and supported investigations. Add project-scoped authentication, tool documentation, authorization tests, and evidence evaluations.
  - **Done when:** An external agent can retrieve only authorized information through the documented toolset.

**Milestone:** Proposed MVP complete, including profiles, basic segments, one useful integration, an evidence-backed assistant, and read-only MCP access.

## Phase 8 — Expansion after validation

- [ ] **49. Add saved reports, exports, and alerts.** Support saved/custom reports, scheduled delivery, anomaly thresholds, and controlled sharing/exports.
  - **Done when:** Schedules and alerts operate with correct recipient permissions, bounded queries, and visible delivery history.
- [ ] **50. Add activation destinations.** Begin with one webhook, CRM, or email destination. Enforce consent, eligibility, suppression, frequency limits, idempotency, membership removal, and destination reconciliation where supported.
  - **Done when:** Eligible data is delivered once per intended action and withdrawal/removal behavior is verified.
- [ ] **51. Build workflow execution, then its visual builder.** Implement durable triggers, waits, branching, per-customer state, retries, cancellation, history, test mode, and approvals before adding drag-and-drop editing.
  - **Done when:** A workflow survives restarts, cancels correctly, and does not duplicate external actions.
- [ ] **52. Add governed MCP writes.** Introduce scoped segment creation and approval-gated activation/workflow tools with idempotency and audit records.
  - **Done when:** Consequential actions require the defined approval and cannot be repeated accidentally.
- [ ] **53. Add predictive scoring.** Start with measurable rules. Introduce purchase/churn/value models only with sufficient representative, consented data; include evaluation, confidence, freshness, explanations, and drift monitoring.
  - **Done when:** Scores meet documented evaluation criteria and their limitations are visible.
- [ ] **54. Add optional replay and heatmaps.** Introduce suitable storage, masking, sensitive-page exclusions, consent controls, sampling, short retention, restricted access, and friction analysis.
  - **Done when:** Sensitive content is excluded/masked in verified examples and replay follows the project's privacy mode.
- [ ] **55. Add advanced attribution and further integrations.** Prioritize additional connectors, advertising spend, attribution models, recommendations, experiments, and feature-adoption reports using validated demand and source-data quality.
  - **Done when:** Each selected addition has its own scope, data requirements, success measure, and verified report behavior.

## Ongoing requirements and release gates

These accompany implementation; they are not work to postpone until task 55.

- [ ] **CI and quality checks.** Start with existing SDK build/type/test checks. Add Go, migrations, cross-service tests, dashboard, and Python checks as components appear. Run checks appropriate to each change.
- [ ] **Observability.** From the first service, add structured logs and metrics for accepted/rejected events, queue depth/age, retries, dead letters, processing lag, query latency, and freshness. Add useful traces, dashboards, and actionable alerts as the pipeline grows.
- [ ] **Security and project isolation.** Verify authorization in APIs, queries, jobs, exports, integrations, and AI tools. Use managed secrets, scoped credentials, encrypted transport, restricted database access, and audit trails. Keep sensitive event contents out of logs.
- [ ] **Privacy enforcement.** Apply data minimization, consent/mode rules, retention, and deletion protections from initial collection onward. Task 34 completes user-facing lifecycle operations; it does not start privacy work.
- [ ] **Performance and capacity.** Benchmark ingestion, the PostgreSQL queue, batching, query cost, and dashboard freshness against task 02 targets. Include overload/recovery behavior and SDK size/browser overhead. Add Kafka, Redis, replicas, or extracted services only when measurements justify them.
- [ ] **Deployment and recovery before external onboarding.** Add service images, production configuration, staging, migration procedures, secrets, backups, restore verification, monitoring, and incident runbooks. Choose capacity and availability from measured needs; a single VM is not highly available.
- [ ] **Usage and paid-launch readiness.** Meter accepted/processed events with defined billing semantics early. Before paid launch, add usage views, quotas, plans, billing reconciliation, and cost tracking, including separately expensive AI/replay/activation workloads where relevant.
- [ ] **Documentation and acceptance evidence.** Keep setup, contracts, architecture, API examples, limitations, and runbooks current. Record relevant verification with each completed task.

## Immediate next work

Begin with tasks **01–06** to establish the minimum scope, contracts, and operating assumptions. The next implementation milestone is **production ingestion with durable PostgreSQL acceptance**, followed by worker processing into ClickHouse. The existing SDK is the client for this path; the local memory receiver is not the production foundation.
