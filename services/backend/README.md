# FastAPI backend and Clerk dashboard

The scheduled [AI Marketing Recommendations feature](../../docs/marketing-recommendations.md)
adds the 6 AM analysis/review/suggestion pipeline, saved evidence and home-screen
dropdown. It starts automatically with the backend after applying migration 009
and configuring ClickHouse and `BACKEND_AGENT_API_KEY` (or `OPENAI_API_KEY`). `/readyz` exposes its
configuration/running status under `marketing`; no separate cron process is needed.

## Analytics agent foundation

`neksora_backend.agents` contains `BaseAgent`, `AgentConfig`, `AgentRunSettings`
and `AnalyticsAgent`. The structure adapts the shared prompts, lazy model creation
and bounded tool loop from
[enterprise-rag-system](https://github.com/Hitesh-s0lanki/enterprise-rag-system/blob/main/src/agents/base_agent.py)
for analytics only. This is an internal module; it does not add an HTTP endpoint.

`AnalyticsAgent` exposes only aggregate totals and daily trends through the existing
parameterized analytics queries. Organization, project, environment, reporting
window and filters come from trusted backend code, never model tool arguments.
Each tool returns the reporting window, filters and metric definition with its data.
No raw SQL, customer records, ingestion, web search or write tools are exposed.

Set `BACKEND_AGENT_API_KEY` to enable model calls. Optional `BACKEND_AGENT_MODEL`,
`BACKEND_AGENT_MAX_OUTPUT_TOKENS`, `BACKEND_AGENT_TIMEOUT_SECONDS`,
`BACKEND_AGENT_MAX_RETRIES` and `BACKEND_AGENT_MAX_INPUT_CHARACTERS` configure the
provider. See `.env.example`. Clients are created lazily and closed after each run;
ordinary backend startup does not require an agent key.

Create an agent per request using the existing authorized `Scope`, validated
`Window`, `ClickHouse` store and a required `authorize(scope)` callback. The callback
must recheck the current user's organization membership, project ownership and
project environment using the existing access helpers, raising on denial. The
agent calls it before execution, before each tool read and before returning an
answer. Do not pass authorization supplied by a client or model. Keep database
resources used by the callback open for the whole run.

```python
from neksora_backend.agents import AnalyticsAgent, AgentRunSettings

# scope, window, store and recheck_access are supplied by trusted backend code.
agent = AnalyticsAgent(
    scope=scope,
    window=window,
    store=store,
    authorize=recheck_access,
    settings=AgentRunSettings(max_model_calls=4, max_tool_calls=6, timeout_seconds=120),
)
result = await agent.arun("Summarize traffic totals and daily trends.")
# result["messages"] includes tool evidence and the final model response/usage.
```

Synchronous workers can use `agent.run(...)`. Model and tool budgets fail with an
error; the async deadline covers retries and tool execution. Access, validation,
database and provider failures propagate to the caller. Inject `llm=` for tests or
a caller-managed LangChain chat model; injected clients remain caller-owned.
Answers remain model-generated and need product evaluation before user-facing
deployment. Revenue, conversion, segmented investigation, streaming delivery and
scheduled summaries are outside this initial module.

The dashboard lives in `apps/dashboard` (Next.js App Router). Clerk supplies sign-in,
sign-up, account UI, and sessions. FastAPI verifies Clerk session JWTs using the
configured instance's JWKS, RS256 signature, issuer, expiration, not-before,
authorized-party origin, user subject, and session ID. There are no application
passwords, password reset handlers, or locally minted login tokens.

PostgreSQL owns analytics tenant IDs. Workspaces link to Clerk Organizations for
team invitations and membership management. For linked workspaces, authorization
checks Clerk's current membership on every request and fails closed if Clerk is
unavailable. Local membership rows cache workspace discovery and the original owner
label; they cannot override a Clerk removal or demotion. Unlinked workspaces retain
legacy access until their owner enables member management. Browser collection keys
cannot authenticate to this API.

## Run locally

Requirements: Node.js 22+, Python 3.12+, uv, and the existing PostgreSQL database.
Docker is needed only for disposable integration tests.

From the repository root:

```sh
npm ci
uv sync --directory services/backend --locked
cp apps/dashboard/.env.example apps/dashboard/.env.local
cp services/backend/.env.example services/backend/.env
```

Set the dashboard's publishable and secret keys to your Clerk application's keys.
Set `BACKEND_CLERK_ISSUER` to that application's HTTPS Frontend API origin, and
`BACKEND_DATABASE_URL` to the same PostgreSQL database used by ingestion.
`BACKEND_AUTHORIZED_PARTIES` is a JSON array of exact dashboard browser origins;
include the production dashboard origin when deploying. No JWT template or custom
Clerk token claims are required. JWT verification uses the public issuer/JWKS.
Set `BACKEND_CLERK_SECRET_KEY` to the same instance key as Next.js for Clerk team
management. Enable Organizations in that Clerk instance, with optional membership
during migration so existing users can still sign in before their workspaces are
linked. Missing keys cause linked workspace requests to fail closed.

Apply PostgreSQL migrations with the existing migration owner and runner:

```sh
npm run ingestion:migrate
```

This applies all migrations, including access control, lifecycle jobs, and
`004_dashboard_operations.sql` for audit records and email invitations, plus
`005_collection_diagnostics.sql` for bounded collector receipts, and
`008_clerk_organizations.sql` for the stable tenant-to-Clerk mapping.
Migrations are explicit; starting either app does not alter the database. The
backend runtime database role needs schema USAGE and SELECT/INSERT/UPDATE/DELETE
on `neksora_backend.memberships`, `neksora_ingestion.organizations`,
`neksora_ingestion.projects`, `neksora_ingestion.collection_keys`,
`neksora_backend.invitations`, `neksora_backend.audit_records`, and
`neksora_lifecycle.jobs` / `neksora_lifecycle.tombstones`, and SELECT on
`neksora_ingestion.collection_diagnostics`. The ingestion role needs INSERT/UPDATE
on the diagnostics table; migrations still use a separate owner.
Use a separate database owner for migrations.

In separate terminals:

```sh
npm run backend:dev
npm run dashboard:dev
```

Open **http://localhost:3001/app**. The sample SDK demo can continue using port 3000.
Sign up through Clerk, create a workspace and project, then generate a collection
key. Set the project's allowed origins to the exact origins of the tracked website.
Use the returned `pk_` key with the existing SDK and Go ingestion endpoint.

The browser calls `/api/backend/*` on Next.js. That proxy obtains the current
Clerk session token server-side, validates the Origin on writes, forwards only
its allowlisted routes, and calls FastAPI with a Bearer header. It never forwards a
browser-selected upstream URL. All API responses disable caching. FastAPI also
accepts direct Bearer requests from trusted clients; cookie authentication and
cross-origin browser access are deliberately not configured there.

## Roles

For linked workspaces, Clerk's built-in member manager controls invitations,
revocation, removal and role changes. `org:admin` maps to application admin access;
`org:member` and unrecognized custom roles map to read access. Original application
owners retain owner-only data operations while they remain Clerk admins. Clerk
admins manage other admins according to Clerk's permissions. Do not expose custom
roles until their application permissions have been mapped explicitly.

`POST /v1/organizations/{id}/clerk` lets an existing owner link a workspace without
changing its analytics tenant UUID. Existing members are copied into Clerk, with
owners/admins assigned `org:admin`. Stable slugs and private workspace metadata make
partially completed linking retryable. Pending legacy invitations are revoked and
must be resent from Clerk. Accepted Clerk memberships are discovered by
`GET /v1/organizations`; role changes and removals are checked live during access.
Legacy member and invitation mutation endpoints reject linked workspaces to prevent
separate permission systems from granting access.

Unlinked workspaces retain the previous owner/admin/member rules, including the
last-owner guard. They use PostgreSQL membership checks until linked. JWT session
revocation follows Clerk's short-lived token expiry; JWT validation does not perform
an online session lookup on every request. Clerk profile and password records are
not copied into PostgreSQL.

Existing organizations created by the ingestion CLI remain inaccessible until an
operator explicitly assigns their first owner. There is no public "claim tenant"
endpoint. An operator with database access can run a transaction that locks the
organization, verifies it has no memberships, and inserts its verified Clerk owner's
ID into `neksora_backend.memberships`. Do not assign an existing organization based
on a name, email domain, or browser-supplied ownership claim.

## API

Interactive OpenAPI docs: **http://127.0.0.1:8000/docs**. Use the Authorize dialog
with a current Clerk session token. All `/v1` routes require that token.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/healthz`, `/readyz` | Process and database/schema readiness |
| GET | `/v1/me` | Verified Clerk user ID |
| GET, POST | `/v1/organizations` | List memberships' organizations; create with caller as owner |
| GET, POST | `/v1/organizations/{org}/memberships` | List/add memberships |
| PATCH, DELETE | `/v1/organizations/{org}/memberships/{user}` | Change role/remove membership |
| GET, POST | `/v1/organizations/{org}/projects` | List/create tenant projects |
| GET, PUT | `/v1/organizations/{org}/projects/{project}` | Read/replace project settings |
| GET, POST | `/v1/organizations/{org}/projects/{project}/keys` | List metadata/create browser collection key |
| DELETE | `/v1/organizations/{org}/projects/{project}/keys/{key}` | Revoke active key |
| POST | `/v1/organizations/{org}/projects/{project}/keys/{key}/rotate` | Atomically revoke and issue replacement |

Project settings include name, test/production environment, enabled state, exact
allowed origins, identified-field policy, and event rate. `PUT` replaces all settings;
read the current resource before updating a subset. Project lists support `limit`
(default 100, maximum 1000) and `offset`. Other lists currently return at most 1000
records. Unknown/cross-tenant resources return 404; insufficient roles return 403;
duplicates and last-owner conflicts return 409; invalid bodies return 422;
unavailable database/JWKS dependencies return 503.

Collection keys use 32 cryptographically random bytes and the collector-compatible
`pk_` prefix. Only SHA-256 digests are stored. Creation and rotation return the raw
key once; lists return IDs, labels, prefixes, timestamps, and creator IDs. Rotation
revokes the old key and issues the new one in a single transaction. Revocation and
settings changes affect new collector lookups immediately; they do not cancel
already accepted batches. These public collection keys grant event submission,
not dashboard or management API access. Private machine-to-machine management
credentials are outside this phase.

## Analytics query API

Analytics GET endpoints live under
`/v1/organizations/{organization_id}/projects/{project_id}/analytics/` and require
a verified Clerk Bearer token and a current organization membership, including the
member role. The project must belong to that organization. Unknown and inaccessible
organizations/projects return 404 before ClickHouse is queried. These are backend
endpoints; dashboard proxy integration is a separate concern.

| Suffix | Result |
| --- | --- |
| `totals` | One row with events, pageviews, unique_users, sessions |
| `trends` | Same metrics by selected timezone bucket; `interval=hour`, `day` (default), or `week` (Monday) |
| `pages` | Page events grouped by sanitized page URL |
| `sources` | Events grouped by source, medium, referrer |
| `campaigns` | Events grouped by source, medium, campaign, term, content |
| `devices` | Events grouped by device_type, browser, os |
| `geography` | Events grouped by country_code, region, city |
| `sessions` | Session IDs, timestamps, event/pageview counts, duration/engagement in milliseconds, landing page, resolved person and dimensions |
| `overview` | Current totals, engagement, bounce rate, and equal-length preceding period (`compare=false` skips comparison) |
| `events` | Recent processed event metadata; raw properties and identity fields are omitted |
| `event-names` | Discover event types/names with their metrics |
| `status` | Retained processed-event count, latest timestamps, active sessions and event count in the last five minutes |

Pass `environment=test` or `environment=production`, matching the authorized
project's current environment. A mismatch returns 422. Optional `start` and `end`
are ISO 8601 timestamps **with a timezone**. Defaults are now minus 30 days and now;
start is inclusive and end exclusive, at ClickHouse millisecond precision. The
window must be positive and no longer than 90 days. Breakdowns and sessions accept
`limit` (default 100, maximum 1000) and `offset` (default 0, maximum 100000), with
stable ordering. Invalid query parameters return 422. Event queries also accept exact-match
`page_url`, `event_name`, `country` (uppercase ISO code), `device`
(desktop/mobile/tablet), `source`, `medium`, `campaign`, `term`, `content`,
`region`, and `city` filters. `timezone` accepts an IANA name and
defaults to UTC; it controls trend bucketing. Boundaries are still the supplied
absolute timestamps. Session rows additionally require matching events in the
window when filters are used.

`overview` engagement sums recorded engagement milliseconds in sessions with IDs.
A bounced session has at most one pageview and less than 10 seconds of recorded
engagement **within the event window**. Bounce rate is bounced sessions / observed
sessions, or zero if none. It is not a conversion metric. Preceding periods can
extend beyond the 90-day retention horizon; the UI warns about incomplete data.
`events` is capped at 200 rows per request and `event-names` at 200. `status` uses
the retained 90-day horizon and the server's current time, independently of report
filters. Missing processed activity does not prove acceptance or rejection by the
collector. `status?event_id=UUID` distinguishes `processed`, `accepted`, and `not_found`.
Accepted receipts are best-effort evidence from the collector after a broker
acknowledgement, covering at most 200 event IDs from the latest accepted batch for
24 hours. `not_found` does not mean rejected: a receipt may be missing, replaced,
expired, or written slightly after its HTTP acknowledgement. `collector` includes
submission counters, acknowledgement time, and the latest project-scoped rejection
code/time, without exposing the UUID receipt list. Submission counters include
retries and start when diagnostics are deployed. Invalid keys and invalid batches
rejected before tenant resolution cannot be attributed to a project. Neither
payloads, collection keys, IPs, identities, nor raw failure messages are recorded.
Counters and latest diagnostic codes remain bounded to one row per project and
environment; event IDs are hidden after 24 hours and replaced on new acceptance.

For example, using a trusted client's Bearer header, request:

```text
GET /v1/organizations/{org}/projects/{project}/analytics/totals?environment=test&start=2026-11-01T00:00:00Z&end=2026-11-30T00:00:00Z
```

Responses contain `start`, `end`, `environment`, and a `data` array. Totals returns
one zero-filled metric row for an empty window; other queries return an empty
array. Trends omit empty buckets; chart data exposes the exact reported buckets. Breakdown rows contain all four metrics and their
grouping fields. Missing dimensions are empty strings. Acquisition uses the
session's original campaign/referrer when session context is present, falling back
to event context for older events. Pages includes page events only; other event
queries include all event types. Breakdown distinct counts are per group and
should not be summed to compute overall unique users or sessions.

Event metrics read the retained, deduplicated `analytics_events` view. Unique users
count resolved `person_id` values; anonymous visitors without an identity contribute
zero unique users. Missing session IDs are excluded from distinct session counts.
Sessions reads the derived `sessions` view, selecting sessions whose **first retained
event** is in the requested window and returning their full retained metrics. Thus
session rows and event-window totals can differ for sessions spanning the window.
All queries bind organization, project, environment, dates and pagination as typed
parameters. Queries have execution, memory, scan and result limits.

Apply all ClickHouse migrations with `npm run worker:migrate`, then configure
`BACKEND_CLICKHOUSE_URL` with the **HTTPS HTTP interface** (normally port 8443),
`BACKEND_CLICKHOUSE_DATABASE`, `BACKEND_CLICKHOUSE_USER`, and
`BACKEND_CLICKHOUSE_PASSWORD`. The worker's native TLS address on port 9440 is
not an HTTP endpoint. Use a dedicated read-only ClickHouse account with SELECT on
`events_raw`, `events`, `identity_links`, `analytics_events`, and `sessions` in that
database, including underlying view dependencies. TLS certificates are always
verified; set `BACKEND_CLICKHOUSE_CA_FILE` for a custom CA. The timeout defaults to
15 seconds and is configurable from 1–60 seconds. With no URL configured,
management continues working and analytics returns 503. Upstream failures and
resource-limit errors also return 503 without exposing SQL or credentials.

Geography consumers must display the [IP Geolocation by DB-IP](https://db-ip.com)
attribution described in `docs/analytics-dimensions.md`.

## Team and data operations

| Method | Path | Access |
| --- | --- | --- |
| GET, POST | `/v1/organizations/{org}/invitations` | Admin/owner; only owners invite admins |
| DELETE | `/v1/organizations/{org}/invitations/{id}` | Admin/owner; only owners revoke admin invitations |
| GET | `/v1/invitations` | Pending invitations matching the caller's verified Clerk emails |
| POST | `/v1/invitations/{id}/accept` | Matching verified email; preserves existing membership roles |
| GET, POST | `/v1/organizations/{org}/projects/{project}/jobs` | Admin/owner, scoped to current project environment |
| GET | `/v1/organizations/{org}/projects/{project}/jobs/{id}/download` | Admin/owner; complete unexpired export only |
| GET | `/v1/organizations/{org}/audit-records` | Admin/owner |

Job bodies include `kind` (`export` or `delete`), `subject_kind` (`user`, `visitor`,
or `project`), and `subject_value` for user/visitor subjects. Deleting a whole
project also requires its owner's role and an exact `confirm_project_id`.
Deletion markers use the worker's SHA-256 contract and project advisory lock;
future matching collection is suppressed as soon as the request commits. The
worker performs physical deletion and export asynchronously. No HTTP request
executes a CLI process or embeds database credentials in a browser response.

Set `BACKEND_EXPORT_DIR` and `WORKER_EXPORT_DIR` to the **same private durable
storage** (both default to repository `data/exports` locally). Downloads stream
only UUID-named regular files and reject missing, expired, invalidated, unready,
or symlink artifacts. Pending deletions block existing export downloads. A
project advisory lock is retained through streaming to serialize deletion and
downloads. The Next.js proxy streams attachments and preserves download headers.

Successful mutations commit an audit record in the same PostgreSQL transaction;
failed changes roll back the audit record too. Audit records contain the actor,
method, resource path and time, never tokens, keys, emails or submitted payloads.
Request logs include route templates, status and duration. Authenticated traffic
is capped at `BACKEND_REQUESTS_PER_MINUTE` (default 240) per user **per backend
process**, with 429 and Retry-After. Multi-process deployments should also use a
shared gateway rate limit. `/readyz` verifies PostgreSQL operation tables and,
when configured, ClickHouse analytics/session views. The frontend proxy allows
150 seconds for a backend request, covering two sequential comparison queries at
the backend's maximum 60-second query timeout plus connection overhead. Downloads
have a separate 300-second streaming timeout. The default query timeout remains
15 seconds.

Run ingestion and the worker for collection verification and privacy jobs:

```sh
npm run ingestion:start
npm run worker:start
```

The dashboard includes reports, filters, comparisons, recent processed events,
installation snippets with consent pending, and privacy-job controls. Configure
`NEXT_PUBLIC_TRACKER_URL` and `NEXT_PUBLIC_COLLECTOR_URL` for deployed websites;
the collector's localhost default is for local development only. The snippet
uses `data-project-key` and stays paused until the host calls
`window.neksora('setConsent', true)` through its consent flow.

## Verification

```sh
npm run dashboard:check
npm run dashboard:build
npm run dashboard:test
npm run backend:check
npm run backend:test:integration
```

`backend:check` runs JWT and analytics query/transport tests and skips database tests unless
`BACKEND_TEST_DATABASE_URL` is supplied. `backend:test:integration` provisions and
removes disposable PostgreSQL and ClickHouse containers, applies every migration,
and runs all tests, including analytics SQL against real deduplicated events,
identity links, dimension groups, and sessions. It never reads local credentials. The test database name must be
`neksora_backend_test`; tests reset the two application schemas there.

Tests cover invalid/expired/wrong-issuer JWTs, missing authentication, tenant and
project isolation, live membership revocation, privilege escalation, concurrent
last-owner removal, settings validation, key hashing/rotation/revocation, and the
collector's key-resolution SQL. CI runs the full database suite and builds the
dashboard. Live Clerk sign-in requires configured application keys and a manual
browser check; test identities and signing keys are local fixtures only.

The dashboard browser suite mounts the real analytics components with mocked API
responses in an isolated browser. It verifies filter requests, data/error states,
installation attributes, export requests, deletion confirmation and 320px layout.
It does not sign in as a real Clerk user or send invitations. Test the configured
Clerk sign-in and invitation email delivery manually in the connected instance.


`GET .../analytics/realtime?environment=test` provides an exact server-clock
rolling 30-minute snapshot with unique users, sessions, events, per-minute
zero-filled activity, location and UTM breakdowns (up to 100 combinations), and
events missing identity/location. Report dates do not change this window;
other analytics filters apply. Daily active users are daily `unique_users` from
`trends`, using the requested timezone. These are event-active identities;
anonymous events without `person_id` do not contribute to DAU or realtime users.
See [counting and activation details](../../docs/analytics-dimensions.md#daily-and-realtime-activity-reports).
