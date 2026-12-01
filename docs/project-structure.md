# neksora. — Project Structure and Service Architecture

**Status:** Proposed target structure with an implemented browser SDK, local demo, and initial Go ingestion and worker services. See [current ingestion architecture](architecture.md) and [service setup](../services/ingestion/README.md).
**Last updated:** 27 November 2026.
**Product requirements:** [Product idea](idea.md).

**Ordered implementation checklist:** [Project build roadmap](build-roadmap.md). Use this roadmap to pick up individual tasks, review their completion criteria, and track progress from the current SDK through the proposed MVP and later features.

**Feature specifications:** [Feature list and individual specifications](features/README.md).

This document describes the proposed monorepo layout, application services, storage components, and deployment approach for neksora., the customer intelligence platform. The tree is a target layout; it does not mean every directory or service already exists.

## 1. Current implementation

The following components are implemented:

- `packages/sdk-web/`: browser analytics SDK, TypeScript source, generated JavaScript, unit tests, browser integration test, and SDK documentation.
- `examples/website-tracking/`: interactive demo and a development-only event receiver.
- `scripts/build-sdk.mjs`: standalone browser script bundling.
- Root `package.json` and `package-lock.json`: JavaScript workspace, development dependencies, and shared commands.
- `docs/idea.md`: product requirements and roadmap.

The default demo now uses the hosted tracker and live ingestion/worker pipeline, with ClickHouse readback. Its explicit `demo:memory` mode retains the latest 100 events in server memory. It is not the production ingestion service and does not provide durable event storage. The initial ingestion service and PostgreSQL operational migrations are now implemented; initial worker processing and ClickHouse storage are also implemented; advanced enrichment, backend APIs, and dashboard remain planned.

Unused root Python scaffolding has been removed. When the Python intelligence service is introduced, its application code, dependencies, and any Python version pin should live under `services/intelligence/`; any future root Python configuration should have an explicit repository-wide purpose.

## 2. Proposed folder structure

```text
Realtime-data-streaming/
│
├── apps/
│   └── dashboard/                    # Next.js dashboard
│       └── src/
│           ├── app/
│           ├── components/
│           ├── features/
│           └── lib/
│
├── packages/
│   ├── sdk-web/                      # Implemented browser SDK
│   │   ├── src/
│   │   │   ├── index.ts              # Main SDK and event delivery
│   │   │   ├── browser.ts            # Script entry point: window.neksora()
│   │   │   ├── types.ts              # Public types and event contracts
│   │   │   ├── privacy.ts            # Redaction and safe page context
│   │   │   ├── navigation.ts         # SPA navigation
│   │   │   ├── session.ts            # Sessions and visitor lifecycle
│   │   │   ├── engagement.ts         # Active engagement time
│   │   │   ├── measurement.ts        # Automatic interaction collectors
│   │   │   └── ecommerce.ts          # Ecommerce validation
│   │   ├── dist/                     # Generated build output; ignored by Git
│   │   │   ├── tracker.js            # Standalone script for websites
│   │   │   └── index.js              # Importable SDK; includes supporting modules
│   │   ├── test/
│   │   ├── test-browser/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── README.md
│   │
│   ├── contracts/                    # Shared API/event schema definitions
│   ├── go-platform/                  # Shared Go logging, project and DB utilities
│   └── ui/                           # Shared dashboard components
│
├── services/
│   ├── ingestion/                    # Go: receive and durably accept events
│   │   ├── cmd/server/
│   │   ├── internal/
│   │   │   ├── handlers/
│   │   │   ├── validation/
│   │   │   ├── ratelimit/
│   │   │   └── queue/
│   │   └── go.mod
│   │
│   ├── backend/                      # Go: dashboard and business APIs
│   │   ├── cmd/server/
│   │   ├── internal/
│   │   │   ├── auth/
│   │   │   ├── projects/
│   │   │   ├── analytics/
│   │   │   ├── customers/
│   │   │   ├── identity/
│   │   │   ├── segments/
│   │   │   ├── integrations/
│   │   │   ├── privacy/
│   │   │   └── audit/
│   │   └── go.mod
│   │
│   ├── worker/                       # Go: background processing
│   │   ├── cmd/worker/
│   │   ├── internal/
│   │   │   ├── events/
│   │   │   ├── deduplication/
│   │   │   ├── enrichment/
│   │   │   ├── sessions/
│   │   │   ├── profiles/
│   │   │   ├── segments/
│   │   │   ├── connectors/
│   │   │   ├── deletion/
│   │   │   └── retries/
│   │   └── go.mod
│   │
│   └── intelligence/                 # Python: AI assistant and MCP
│       ├── src/
│       │   ├── assistant/
│       │   ├── investigations/
│       │   ├── tools/
│       │   └── mcp/
│       ├── tests/
│       └── pyproject.toml
│
├── databases/
│   ├── postgres/
│   │       └── migrations/               # Projects, profiles, audit and jobs
│   └── clickhouse/
│       └── migrations/               # Events and analytics tables
│
├── infra/
│   ├── docker/                       # Service Dockerfiles
│   ├── compose/                      # Local development stack
│   ├── deployment/                   # Production deployment configuration
│   └── observability/                # Logs, metrics, traces and alerts
│
├── examples/
│   └── website-tracking/             # Implemented local SDK demo
│       ├── index.html
│       └── server.mjs                # Memory-only development receiver
│
├── tests/
│   ├── integration/                  # Cross-service tests
│   ├── e2e/                          # Complete customer flows
│   └── load/                         # Throughput and latency benchmarks
│
├── scripts/
│   └── build-sdk.mjs                 # Implemented browser bundle builder
│
├── docs/
│   ├── idea.md
│   ├── project-structure.md          # This document
│   ├── build-roadmap.md              # Ordered implementation tasks and completion criteria
│   ├── features/                     # Feature index and individual specifications
│   │   └── README.md                 # Feature list; links to each specification
│   ├── architecture.md              # Future detailed technical design
│   ├── event-model.md                # Future canonical event model
│   └── runbooks/
│
├── .github/
│   └── workflows/
│
├── package.json                      # JavaScript workspaces and shared commands
├── package-lock.json
├── .env.example
├── .gitignore
└── README.md
```

Create planned directories when their implementation begins. The `dist/` listing shows the principal SDK entry points; the build also generates declarations, supporting modules, and a source map.

## 3. Application services

| Service | Technology | Responsibility | Status |
| --- | --- | --- | --- |
| Dashboard | Next.js / TypeScript | Project setup, analytics reports, customer profiles, segments, and installation debugger | Planned |
| Ingestion API | Go | Receive browser SDK events, validate project keys and payloads, enforce collection rules and rate limits, and acknowledge JetStream acceptance | Initial collector implemented; server credentials and hosting planned |
| Backend API | Go | Authentication, projects, analytics queries, customer profiles, identity operations, and segment definitions | Planned |
| Worker | Go | Consume accepted events, write retry-safe ClickHouse batches, retry failures, and persist dead letters | Initial worker implemented; enrichment and profile updates planned |
| Intelligence + MCP | Python | Evidence-backed AI investigations and governed tools for external agents | Planned for AI phase |

The analytics foundation needs four application services: dashboard, ingestion, backend, and worker. Adding intelligence and MCP brings the complete proposed MVP to **five application services**.

The worker does not need a public HTTP endpoint. The SDK is a distributed client library and static script; it is not another backend service. Customer profiles, identity resolution, segmentation, integrations, and privacy operations should begin as backend/worker modules rather than separate deployments.

## 4. Storage and infrastructure

| Component | Purpose | Initial approach |
| --- | --- | --- |
| PostgreSQL | Projects, identity mappings, profiles, segment definitions, and job state | Required |
| ClickHouse | Event storage and analytical queries, including funnels and retention | Required |
| Durable event queue | Buffer accepted events for retryable processing | Required capability; NATS JetStream initially |
| Redis | Shared cache, rate limits, and ephemeral state | Add if justified by deployment needs |
| Kafka | Alternative event broker | Not required by the initial JetStream implementation |
| Object storage | Backups, exports, and later optional replay/model artifacts | Introduce as needed |
| Observability | Operational logs, metrics, traces, and alerts | Required capability |

The initial implemented broker is NATS JetStream; PostgreSQL stores project configuration and rate counters rather than event payloads. The broker and database must be benchmarked against expected event volume. The ingestion API must acknowledge success only after durable acceptance; processing and database writes must tolerate retries and preserve stable event IDs for deduplication.

## 5. Proposed data flow

```mermaid
flowchart TD
    SDK[Browser SDK / Server clients] --> ING[Ingestion API]
    ING --> Q[(Durable queue)]
    Q --> W[Worker]
    W --> CH[(ClickHouse)]
    W --> PG[(PostgreSQL)]

    UI[Dashboard] --> API[Backend API]
    API --> CH
    API --> PG

    UI --> AI[Intelligence + MCP]
    AG[External AI agents] --> AI
    AI --> API

    EXT[Shopify / Other sources] --> API
    API --> Q
```

The intelligence service should use governed backend operations so tenant permissions, field masking, query limits, and auditing apply consistently. The production ingestion and processing services must independently validate browser claims, including consent and identity associations.

## 6. Services versus servers

An application service is a logical deployment. A server or VM is a machine that hosts deployments. Multiple services can run on one machine; a single service can also have replicas across multiple machines.

| Deployment stage | Application deployments | Data components | Physical servers / VMs |
| --- | --- | --- | --- |
| Local analytics foundation | 4 | PostgreSQL and ClickHouse | Developer machine; no remote server required |
| Complete proposed MVP, including AI/MCP | 5 | PostgreSQL and ClickHouse | Can share one VM for a demo or pilot |
| Small production starting point | 5 | PostgreSQL and ClickHouse | Example: 2 application VMs plus managed databases |
| Highly available production | Multiple replicas | Replicated or managed databases | Determined by workload and availability targets |

The legacy deployment counts above exclude the now-selected NATS JetStream broker; the current pipeline requires PostgreSQL, NATS JetStream, and ClickHouse. Adding Redis would add another infrastructure component. Managed database services still use underlying infrastructure; they are not included in the count of application VMs.

One possible small production layout is:

```text
Application VM 1
├── Dashboard
├── Backend API
└── Intelligence + MCP

Application VM 2
├── Ingestion API
└── Worker

Managed data services
├── PostgreSQL
└── ClickHouse
```

This example does not provide high availability: each application VM is a single point of failure. Choose capacity and replica counts after measuring event volume, query load, retention needs, and availability requirements.

## 7. Repository conventions

- Keep JavaScript/TypeScript application dependencies in their workspace packages. Root `package.json` coordinates workspaces, shared development tooling, and commands.
- Keep Go dependencies in each service's `go.mod`. A future root `go.work` can coordinate local development across Go modules.
- Keep Python application dependencies in `services/intelligence/pyproject.toml`.
- Use `packages/contracts/` for canonical wire schemas and generated language bindings as services are introduced. SDK TypeScript types currently live in `packages/sdk-web/src/types.ts`; keep them aligned with the future shared contracts.
- Keep service-specific tests beside their implementation. Root `tests/` is for cross-service flows and load testing.
- Keep generated artifacts out of source control and rebuild them for distribution.
- Create shared packages only for demonstrated reuse; avoid moving business logic into a generic shared package.

## 8. Future service separation

When demand and operational needs justify independent deployments, extract:

| Candidate | Reason to separate |
| --- | --- |
| Workflow engine | Durable timers, branching, cancellation, and execution history |
| Connector workers | Provider-specific rate limits, retries, and credentials |
| Prediction workers | Model training, batch scoring, and different compute needs |
| Replay processing | Large payloads, separate storage, sampling, and retention |

These are later architectural options, not required initial services. The immediate next foundation component is production ingestion with durable event acceptance, followed by processing and storage.

## Backend implementation update — 29 November 2026

The management backend is now Python FastAPI in `services/backend/`, replacing the
previously proposed Go backend for this boundary. `apps/dashboard/` uses Next.js
and Clerk for authentication. PostgreSQL stores single-owner projects: each
project is owned by exactly one signed-in Clerk user (`owner_user_id`), and every
signed-in user sees and manages only their own projects. There are no
organizations, memberships, invitations, or Clerk Organizations. The backend
shares collector project settings and hashed collection keys.
The Go ingestion and worker boundaries stay
in place. See [backend setup](../services/backend/README.md).
