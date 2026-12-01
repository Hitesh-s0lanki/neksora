# neksora. — Product Idea

> **Vision:** Collect, unify, understand, predict and act on customer data from a single platform.

**Status:** Product concept / proposed feature roadmap  
**Product name:** neksora.  
**Tagline:** Next-generation customer intelligence  
**Category:** Customer Data Platform (CDP), Web & Product Analytics, Customer Intelligence and Activation

## 1. Product overview

Build neksora., a developer-friendly, AI-native customer data platform that combines website analytics, product analytics, unified customer profiles, audience segmentation, predictive intelligence and marketing automation.

Traditional analytics tools help businesses understand what happened. This product should additionally help them understand which customer journeys contributed to an outcome, why a metric may have changed, what could happen next and what action to take.

The platform should support both privacy-first anonymous analytics and consented, identifiable customer analytics. It should work for SaaS companies, ecommerce stores, marketing agencies and developers.

## 2. Problem statement

- Customer data is scattered across websites, mobile apps, CRMs, ecommerce platforms and advertising platforms.
- Businesses spend time manually combining data and investigating changes in performance.
- Analytics, customer segmentation and activation frequently require separate tools.
- Non-technical teams depend on engineers for tracking, querying and integrations.
- AI agents need reliable, governed access to customer data and analytics tools.

## 3. Core value proposition

| Layer      | Purpose                                                            |
| ---------- | ------------------------------------------------------------------ |
| Collect    | Capture events from websites, applications and external systems.   |
| Unify      | Resolve consented customer identities and build customer profiles. |
| Understand | Measure behavior, conversion, engagement and revenue.              |
| Predict    | Estimate purchase intent, churn and customer value.                |
| Act        | Trigger workflows, sync audiences and enable AI-driven actions.    |

## 4. Differentiation from Plausible Analytics

Plausible is a privacy-first website analytics product. It already provides traffic analytics, custom events, segmentation, funnels and revenue-related analytics. The proposed product extends beyond that scope into persistent customer intelligence and activation.

| Capability                       | Plausible positioning              | Proposed product                    |
| -------------------------------- | ---------------------------------- | ----------------------------------- |
| Website analytics                | Core capability                    | Core capability                     |
| Real-time analytics              | Supported                          | Supported                           |
| Custom events and conversions    | Supported                          | Supported                           |
| Funnels and journeys             | Supported, subject to edition/plan | Supported                           |
| Revenue analytics                | Supported, subject to edition/plan | Supported                           |
| Persistent customer profiles     | Not its privacy-first focus        | Customer 360 profiles               |
| Cross-device identity resolution | Not its privacy-first focus        | Consented identity graph            |
| Session replay                   | Not a core capability              | Optional masked replay              |
| Customer-level lifetime value    | Not its primary focus              | Historical and predicted CLV        |
| Audience activation              | Not its primary focus              | Advertising and CRM sync            |
| Customer workflow automation     | Not its primary focus              | Visual automation builder           |
| Predictive customer intelligence | Not its primary focus              | Scoring and forecasting             |
| Agentic analytics and activation | Not its primary focus              | AI assistant and governed MCP tools |

These are proposed differentiators relative to Plausible, not claims of market-wide uniqueness. Other CDPs, analytics and marketing platforms already offer overlapping capabilities. Product differentiation must be validated through customer interviews and competitor research.

Reference: https://github.com/plausible/analytics and https://plausible.io/docs

## 5. Complete feature catalog

### 5.1 Data collection and tracking SDK

- JavaScript tracking SDK with asynchronous, lightweight loading.
- Automatic page views, route changes for SPAs, referrers and UTM attribution.
- Custom events with typed properties and configurable event schemas.
- Click, scroll, outbound link, form submission and download tracking (opt-in where required).
- Ecommerce events: product viewed, added to cart, checkout started, purchase and refund.
- Browser, OS, device type, language and coarse geographic enrichment.
- Anonymous visitor IDs in identified-analytics mode, subject to consent.
- `identify`, `track`, `page`, `group` and `reset` SDK operations.
- Server-side event ingestion API and future mobile SDKs.
- Client batching, retry, offline buffering and duplicate-event protection.
- Consent-management integration and opt-out support.
- Configurable property allowlists and sensitive-data redaction.
- Live event debugger and installation verification.

### 5.2 Event ingestion and processing

- Project-scoped ingestion keys, authenticated server-side API and rate limits.
- Event validation, timestamp normalization and schema versioning.
- Bot filtering, spam protection and traffic quality classification.
- Event deduplication using stable event IDs.
- Sessionization and derived event properties.
- Enrichment, filtering, transformation and routing rules.
- Batched analytics database writes and backpressure handling.
- Dead-letter queue, retry policies and ingestion monitoring.
- Event replay and backfill where retention and permissions permit.
- Per-tenant usage limits and ingestion health dashboard.

### 5.3 Web and product analytics

- Real-time active visitors and event stream.
- Page views, visits, visitors, engagement and bounce rate.
- Landing pages, exit pages and top content.
- Traffic sources, campaigns, referrers and UTM reporting.
- Geographic, browser, device and operating-system breakdowns.
- Custom goals, conversions and revenue tracking.
- Custom dashboards, date comparisons and saved reports.
- Event trends and property-based breakdowns.
- Conversion funnels with step-level drop-off and time to convert.
- User journeys and path exploration.
- Cohort and retention analysis.
- A/B experiment reporting and feature adoption analytics.
- Scheduled reports, anomaly alerts and CSV/API exports.

### 5.4 Identity resolution and Customer 360

**Tracking foundation implemented in source (1 December 2026):** browser visitor UUIDs, session continuity, stable tenant-scoped customer UUIDs derived from immutable application account IDs, conflict-safe visitor bindings, opt-in profile email, and authorized event inspection/customer filtering. This does not constitute the full verified CRM identity graph. See the [implementation and delivery plan](../implementation.md) for deployment requirements, privacy limits, verification and remaining work.

- Unified customer profile with a stable internal customer ID.
- Link consented anonymous activity to a known customer after identification where permitted.
- Deterministic identity matching using verified account IDs, CRM IDs or other authorized identifiers.
- Cross-device and cross-channel activity consolidation.
- Identity merge history, conflict resolution and controlled profile splitting.
- Customer attributes, tags, consent state and account associations.
- Complete chronological customer event timeline.
- Purchase history, order count, last activity and lifetime value.
- First-touch and last-touch attribution.
- Customer lifecycle stages: new, active, repeat, at risk and churned.
- B2B account-level profiles and user-to-company associations.
- Profile search, filtering and export with access control.

Example: A visitor discovers a store through Google Ads, browses on mobile, signs in, returns on a laptop and purchases. The platform can link eligible events to the same profile after verified identification, rather than treating every visit independently. Do not use covert fingerprinting to bridge identities.

### 5.5 Audience segmentation

- Visual rule builder using event history, customer attributes and calculated metrics.
- Static and continuously updated segments.
- Behavioral, demographic (where lawfully provided), acquisition and lifecycle segments.
- RFM segmentation: recency, frequency and monetary value.
- Nested AND/OR conditions, exclusions and time windows.
- Segment preview, size estimation and membership history.
- Segment overlap and comparison reports.
- Saved reusable segments for analytics, workflows and destinations.
- Example: customers who visited at least five times, added a product to cart in the past seven days and have not purchased since adding it.

### 5.6 Session recordings and behavioral insights

- Optional session replay with explicit configuration and applicable consent.
- Mask all input fields and sensitive content by default.
- Click and scroll heatmaps.
- Rage-click, dead-click and navigation-friction detection.
- Filter recordings by funnel step, segment or error event.
- Link recordings to relevant customer journeys where authorized.
- Sampling, short configurable retention and restricted replay access.
- Disable replay on sensitive pages such as payment or authentication forms.

### 5.7 Ecommerce and revenue intelligence

- Shopify integration and generic order ingestion API.
- Revenue, average order value, repeat purchase rate and refund reporting.
- Customer lifetime value and cohort revenue.
- Product-level performance and cart abandonment analysis.
- Marketing attribution across available customer touchpoints.
- Optional advertising spend ingestion for ROAS and CAC reporting.
- First-touch and last-touch attribution initially; additional models later.
- Reconciliation of orders, refunds and currencies with source systems.

### 5.8 AI analytics assistant and root-cause investigation

- Natural-language questions over governed analytics data.
- Generate reports, charts and explanations from questions.
- Detect statistically meaningful changes in traffic, conversion and revenue.
- Compare affected segments, devices, campaigns, pages and releases.
- Correlate changes with available error, deployment and business events.
- Recommend investigation steps and potential business actions.
- Attach supporting metrics, query definitions, time ranges and evidence to insights.
- Distinguish observed correlations from proven causal relationships.
- Read-only analytics access by default; approve consequential writes separately.
- Scheduled AI summaries and proactive alerts with configurable thresholds.

Example: Conversion fell by 24% relative to the prior period. The assistant identifies that the decline is concentrated in Android checkout sessions and correlates it with an increase in payment errors. It recommends investigation rather than claiming a proven cause.

### 5.9 Predictive customer intelligence

- Purchase propensity scoring.
- Churn-risk prediction.
- Predicted customer lifetime value.
- Repeat-purchase likelihood and next-purchase timing.
- Customer interest classification and product recommendations.
- Segment-level forecasts and prioritization.
- Model confidence, feature freshness and score explanations.
- Model evaluation, drift monitoring and periodic retraining.
- Rules-based scoring as a cold-start fallback when historical data is insufficient.

Predictions are estimates, not guaranteed outcomes. Introduce ML only after sufficient representative, consented historical data is available.

### 5.10 Visual customer automation engine

- Drag-and-drop workflow builder.
- Event triggers, segment entry/exit triggers and scheduled triggers.
- Conditional branches, wait steps and time windows.
- Actions: email, webhook, CRM update, internal notification and audience sync.
- Workflow templates for cart recovery, onboarding, reactivation and churn prevention.
- Test mode, execution history and per-customer workflow state.
- Retries, idempotency, failure handling and manual cancellation.
- Frequency caps, suppression lists, consent checks and unsubscribe enforcement.
- Approval steps for consequential or high-volume actions.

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

### 5.11 Audience activation and integrations

- Sync eligible audience segments to Meta Ads and Google Ads, subject to destination policies and eligibility.
- CRM integrations such as HubSpot and Salesforce.
- Email marketing integrations such as Mailchimp and Klaviyo.
- Shopify, Stripe and generic commerce/payment integrations.
- GA4, Google Search Console and advertising reporting connectors where useful.
- Generic incoming and outgoing webhooks.
- Scheduled and incremental sync with retries and delivery logs.
- Membership removal, consent withdrawal propagation and destination reconciliation where supported.
- Connector permissions, credentials management and sync health monitoring.

### 5.12 Native MCP server and AI agents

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

- Project-scoped authentication and role-based tool permissions.
- Tenant isolation, audit logs and sensitive-field masking.
- Read-only default agent permissions.
- Approval gates and idempotency for external actions.
- Query cost limits, timeouts and protection against unsafe queries.
- SDK and API documentation for external agent developers.

### 5.13 Platform administration and developer experience

- Single-owner projects with per-project analytics scopes; a signed-in user manages only their own projects.
- API key management.
- Separate development and production environments.
- Usage dashboards, quotas, billing and plan management.
- OpenAPI documentation, developer SDKs and integration examples.
- Event schema registry and tracking plan management.
- Configurable dashboards, exports and sharing with appropriate access controls.
- System status, operational metrics and audit trails.

### 5.14 Privacy, security and data governance

- Two explicit operating modes: anonymous analytics and consented customer analytics.
- Anonymous mode must avoid persistent customer identifiers and disable identity resolution, personalized activation and profile-based replay.
- Consent and purpose controls enforced across collection, storage, querying and activation.
- Data minimization, redaction and retention controls.
- Customer data access, export and deletion workflows.
- Deletion propagation across derived profiles, segments and supported destinations; documented backup expiry.
- Encryption in transit and at rest, managed secrets and scoped credentials.
- Tenant isolation, access auditing and least-privilege permissions.
- No covert fingerprinting, unauthorized identity enrichment or sale of personal data.
- Support for relevant privacy obligations; obtain jurisdiction-specific legal review before launch rather than claiming automatic compliance.

## 6. Suggested technical architecture

```mermaid
flowchart TD
    A[Web SDK / Server API / External integrations] --> B[Go ingestion API]
    B --> C[Kafka event stream - optional initially]
    C --> D[Event processing workers]
    D --> E[(ClickHouse analytics)]
    D --> F[Identity and profile service]
    F --> G[(PostgreSQL)]
    E --> H[Analytics API]
    G --> H
    H --> I[Next.js dashboard]
    H --> J[AI assistant and MCP server]
    E --> K[Segmentation and scoring]
    G --> K
    K --> L[Workflow and activation engine]
    L --> M[CRM / Email / Ads / Webhooks]
```

| Component                 | Suggested technology               | Reason                                                       |
| ------------------------- | ---------------------------------- | ------------------------------------------------------------ |
| Tracking SDK              | TypeScript / JavaScript            | Browser-native collection and developer integration          |
| Ingestion API             | Go                                 | Lightweight concurrent HTTP event handling                   |
| Event streaming           | Kafka                              | Durable buffering, decoupling and replay at scale            |
| Processing workers        | Go or Java                         | Validation, enrichment and event transformations             |
| Core business APIs        | Java Spring Boot or Go             | Profiles, projects, permissions and workflow management      |
| Analytics storage         | ClickHouse                         | Columnar OLAP queries on large event datasets                |
| Operational database      | PostgreSQL                         | Transactional metadata, identity mappings and workflow state |
| Cache / short-lived state | Redis or compatible store          | Caching, rate limiting and ephemeral state                   |
| AI / ML services          | Python                             | Analytics investigation, model training and inference        |
| Frontend                  | Next.js / TypeScript               | Dashboard and workflow UI                                    |
| Replay storage            | S3-compatible object storage       | Cost-effective retention of optional replay data             |
| Observability             | OpenTelemetry, Prometheus, Grafana | Metrics, traces and operational monitoring                   |

This is a proposed architecture, not a benchmarked design. Start with the smallest reliable stack; Kafka, Redis, dedicated ML services and multiple backend languages are optional until workload or team requirements justify them. A simple MVP can use Go, PostgreSQL, ClickHouse and Next.js with a durable ingestion strategy.

## 7. Initial data model (conceptual)

| Entity                 | Key fields / responsibilities                                                       |
| ---------------------- | ----------------------------------------------------------------------------------- |
| Organization / Project | Tenant ownership, configuration, keys and privacy mode                              |
| Event                  | Tenant, event ID, name, timestamp, properties, permitted visitor/customer reference |
| Session                | Session ID, start/end, traffic source, engagement metrics                           |
| Customer               | Customer ID, attributes, consent, lifecycle state                                   |
| Identity               | Authorized identifier, customer reference, source and merge history                 |
| Segment                | Rule definition, version, refresh policy                                            |
| Segment membership     | Segment, customer, entry/exit timestamps                                            |
| Workflow / Execution   | Definition, trigger, state, actions and audit history                               |
| Destination / Sync job | Connector configuration, eligibility, sync state and delivery logs                  |
| Prediction / Insight   | Score or metric, evidence, model version, timestamps and confidence                 |

All data entities must be tenant-scoped. Identifiers and sensitive attributes should be stored only where needed. Physical schemas, partition keys and retention policies require a separate technical design.

## 8. Development roadmap

| Phase                     | Deliverables                                                                                                         | Exit condition                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1 — Analytics foundation  | Web SDK, ingestion API, ClickHouse, PostgreSQL, project management, live events, traffic dashboard, privacy controls | A customer can install the SDK and reliably inspect their website events. |
| 2 — Customer intelligence | Identify API, Customer 360, event timeline, funnels, retention and basic segments                                    | Eligible activity can be unified and queried at customer level.           |
| 3 — Integrations          | Shopify, server-side events, order data, webhooks and dynamic segmentation                                           | Website behavior and order data produce actionable audiences.             |
| 4 — AI-native analytics   | Natural-language analytics, evidence-backed investigations, read-only MCP tools                                      | Users can investigate business changes using verifiable data.             |
| 5 — Activation            | Workflow builder, email/CRM actions, audience sync and approval-gated MCP writes                                     | Customers can safely act on eligible segments with auditable outcomes.    |
| 6 — Advanced intelligence | Predictive models, optional replay, heatmaps, advanced attribution and additional connectors                         | Sufficient data and validated demand support advanced features.           |

### Recommended MVP scope

The first release should target web-based SaaS or ecommerce teams (choose one through discovery). Build:

- [ ] Project setup and tracking SDK installation.
- [ ] Reliable event ingestion, validation, deduplication and live debugger.
- [ ] Website dashboard, custom events and basic conversion funnels.
- [ ] Consent controls and tenant isolation.
- [ ] Customer identification, profiles and event timelines.
- [ ] Basic audience segment builder.
- [ ] One useful integration (e.g. Shopify for ecommerce).
- [ ] Evidence-backed AI analytics assistant and a small read-only MCP toolset.

Defer full session replay, visual workflow automation, advertising audience activation and predictive ML until the foundation and customer demand are validated.

## 9. Proposed non-functional requirements

- Measure ingestion throughput, p95/p99 latency and end-to-end event freshness under representative load.
- Acknowledge events according to documented durability guarantees; test retries, failures and duplicate handling.
- Monitor database query latency and memory consumption on realistic analytics queries.
- Enforce tenant isolation in every query, connector and background job.
- Support recovery testing, backups, retention and deletion procedures.
- Track SDK size and browser performance overhead.
- Establish availability, latency, data-loss and cost targets after workload benchmarks and customer discovery.

## 10. Business model and success metrics

### Proposed monetization

- Developer / free tier: limited monthly events, projects and retention.
- Growth tier: higher event limits, profiles, segmentation and AI analytics.
- Business tier: automation, destination integrations and advanced intelligence.
- Enterprise tier: SSO, enhanced audit controls, negotiated limits and support.
- Consider transparent event-based pricing with separately metered expensive AI, replay or activation usage.

Pricing and tier limits remain hypotheses and should be validated with unit economics and willingness-to-pay interviews.

### Product success metrics

- Time from signup to first successfully captured event.
- Percentage of projects actively sending valid events.
- Ingestion reliability and dashboard freshness.
- Number of active customer segments and integrations.
- AI investigation usefulness and evidence accuracy.
- Workflow execution success and attributable business outcomes.
- Customer retention, conversion to paid plans and cost per million processed events.

## 11. Product positioning and validation

Potential competitors include Plausible, Google Analytics, PostHog, Mixpanel, Amplitude, Segment, RudderStack and marketing automation platforms. Do not attempt full feature parity with every category at launch.

**Proposed initial wedge:** A developer-friendly customer analytics platform with unified profiles, evidence-backed AI investigations and native MCP access, followed by governed customer activation.

Validate whether target teams will pay to consolidate analytics and customer intelligence, which existing tools they would replace, which integration matters most and whether AI investigations save measurable time. Confirm the product's differentiation against current competitors before committing to a broad roadmap.

## 12. Final product statement

> neksora. — An AI-native customer data and activation platform that connects customer events across your business, builds unified customer profiles, explains changes in performance and enables teams and AI agents to take governed, measurable action.

The product should evolve from a reliable analytics engine into a customer intelligence and activation platform, rather than starting as an oversized collection of disconnected features.
