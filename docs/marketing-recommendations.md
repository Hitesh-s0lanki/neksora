# AI Marketing Recommendations

The home screen's Reports view contains an expandable **AI Marketing Recommendations**
panel. Saved daily, weekly and monthly reports present a measured observation,
plain-language action bullets and supporting event/traffic/UTM data. Workspace
members can read reports; owners and admins configure the schedule and conversion
event names. Reports use their saved periods independently of the traffic filters.

## Schedule

The default timezone is **Asia/Kolkata**, configurable per project with an IANA
timezone. At or after **06:00 local time**:

| Morning | Complete reporting period |
| --- | --- |
| Monday–Saturday | Previous calendar day |
| Sunday | Previous Sunday 00:00 through this Sunday 00:00 (Sunday–Saturday) |
| 1st of every month | Additional report for the entire previous calendar month |

The 1st also retains its normal daily or weekly report. A complete month runs on
the 1st because a 06:00 report on the last day would miss that day's remaining
hours. Local calendar boundaries handle DST. Comparisons use the previous
day/week/calendar month; monthly traffic comparisons normalize by calendar days.
Reports missed while the scheduler is stopped catch up on the **same local day**
after 06:00. Historical backfill is not automatic.

## Data and recommendation strategy

Only the backend's governed, deduplicated `analytics_events` view is queried.
Every query binds organization, project, environment and time bounds as typed
parameters. Reports save totals for the current and previous periods, top 20 UTM
groups (source, medium, campaign, term, content), top landing pages and top tracked
events. A truncation marker identifies omitted groups. Session campaign values
fall back to event campaign values for older events. This is descriptive SDK
attribution, not proof that a campaign caused a conversion.

Conversion events must be configured explicitly using exact `track` event names.
The conversion metric is **distinct sessions containing any configured conversion
event / distinct sessions with any event in the window**. Multiple conversion
events in a session count once toward converted sessions. No conversion goals
are guessed from event names. Without goals, reports can recommend traffic,
event measurement and UTM improvements, but cannot claim conversion performance.
No spend, revenue, ROI, causal effects or statistically significant differences
are inferred. At least 30 sessions are required for recommendations; this is an
eligibility threshold, not a significance test.

The pipeline runs three agents built on `BaseAgent`:

1. **Analysis:** prioritize eligible, server-computed findings by ID.
2. **Review:** independently keep or reject those findings, including abstaining.
3. **Suggestions:** choose compatible next-step strategies for reviewed findings.

Models use validated structured output and can only select known finding/action IDs.
All three stages use schema tool calls to avoid parsing repeated free-text JSON
envelopes. Invalid or multiple schema responses receive bounded repair feedback
within the existing model-call budget.
The server validates each stage's subset, uniqueness and action compatibility.
Measured statements and action bullets come from server-owned templates, so
unverified model prose and invented numbers cannot enter a displayed report.
Raw UTM values, URLs and event names stay in the evidence; they are not fed into
the model prompts. The report never promises conversion uplift. Suggested actions
are experiments and investigations, not automated campaign changes.

This strategy follows the recommendations to use
[validated structured output](https://docs.langchain.com/oss/python/langchain/structured-output),
[explicit abstention and verifiable grounding](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations),
and [structured boundaries for untrusted data](https://developers.openai.com/api/docs/guides/agent-builder-safety).
Prompts are versioned as `marketing-v1` in the saved payload and stored in
`services/backend/neksora_backend/agents/prompts/marketing_*.md`.

## Run it

1. Apply PostgreSQL migrations using `npm run ingestion:migrate`. Migration
   `009_marketing_recommendations.sql` adds settings, report history and leases.
   Grant the backend/scheduler role SELECT/INSERT/UPDATE/DELETE on both new tables,
   alongside its existing project and lifecycle read access. Keep ClickHouse
   credentials read-only.
2. Configure the existing backend PostgreSQL/ClickHouse/Clerk environment and
   `BACKEND_AGENT_API_KEY` (or standard `OPENAI_API_KEY`) in `services/backend/.env`. Optional
   `BACKEND_AGENT_MODEL` defaults to `gpt-4.1-mini`. The selected provider/model
   must support tool calling.
3. Start the backend normally. Its lifespan automatically starts a supervised
   scheduler task, which scans off the HTTP event loop:

   ```sh
   npm run backend:dev
   ```

   The scan runs on startup and every minute; each project's local 06:00 gate
   decides when to generate. PostgreSQL elects one active scanner across backend
   workers and replicas, with report-level claims as a second protection.
   `/readyz` includes `marketing.status`: `scheduled`, `running`, `standby`,
   `missing_agent_key`, `missing_clickhouse`, `disabled`, or `error`, with last
   check/success timestamps. Missing configuration is logged and prevents model
   work; API management can still run. `standby` means another worker owns the scan.
4. In the dashboard, expand the recommendation panel, open **Recommendation
   settings**, and enter the exact conversion event names for the project.
   Configuration changes apply to future reports; historical reports retain their
   original settings and evidence.

For an immediate due-work tick after 06:00, use:

```sh
npm run backend:marketing:once
# Or limit the tick to one project:
npm run backend:marketing:once -- --project-id YOUR_PROJECT_UUID
```

No separate cron is needed in the default setup. For a separate scheduler
deployment, set `BACKEND_MARKETING_SCHEDULER_ENABLED=false` on the API and run
`npm run backend:marketing` as a supervised process, or install the adjusted
`infra/cron/marketing.cron`. All entry points share the same PostgreSQL scan lock.
Repository commands do not install machine cron entries automatically. Shutdown
stops new project work and waits for the bounded in-flight report before releasing
scheduler resources. Keep the backend running through 06:00; restarting it after
06:00 catches up on due reports for that local day.

## Reliability and access

Reports are unique by project, environment, kind, period and timezone. Atomic
PostgreSQL claims prevent duplicate generation. Failed reports retry after five
minutes; abandoned running claims can be reclaimed after fifteen minutes. Each
report has at most three attempts. Lease tokens prevent an old attempt from
overwriting a newer result. The three-agent pipeline has a 240-second deadline,
with existing per-agent model/tool/retry limits. Each project is isolated from
other projects' failures. Provider errors are saved only as `analysis_failed`;
credentials, prompts and upstream error bodies are not logged.

Project enablement, environment and configuration are checked before model stages
and before saving. Privacy deletion requests invalidate saved reports and
in-flight claims for the project/environment. Pending privacy deletions block
generation until the worker completes them. Reports expire after 90 days from
their period end. Late events and source-data completeness limits are disclosed;
reports are snapshots at their collection time.

Read API: `GET /v1/organizations/{org}/projects/{project}/recommendations`
with optional `kind=daily|weekly|monthly` and bounded `limit` (1–31).
Configuration: `GET` / `PUT` on the same path plus `/settings`; PUT requires an
owner/admin and is audited. The UI polls saved reports once a minute and never
initiates model calls from a read request.

## Verification

```sh
npm run backend:test:integration
npm run dashboard:check
npm run dashboard:test
```

Backend tests cover calendar/DST/leap-year boundaries, partial-data abstention,
strict selection checks, real ClickHouse conversion/UTM aggregates, tenant
authorization, PostgreSQL persistence/leases/retries and privacy invalidation.
The browser harness verifies recommendations, period selection, evidence escaping,
settings, failure recovery and narrow screens with synthetic data. These tests
use fake agent responses, never a paid live model call; production rollout still
needs a real model smoke test and review of recommendation usefulness on real
project data.
