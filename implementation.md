# User tracking: implementation and delivery plan

Updated: 1 December 2026 (Asia/Kolkata).

The tracking foundation below is implemented in source. Database migrations and the new SDK bundle must be deployed to activate it in an installed environment. This is the foundation for [idea.md §5.4](docs/idea.md#54-identity-resolution-and-customer-360); the full CRM identity graph and Customer 360 product remain later work.

## Identity model

| Identifier | Meaning | Lifetime and ownership |
| --- | --- | --- |
| `event_id` / `$event_id` | One occurrence | SDK UUID; unchanged on transport retry |
| `context.session.id` / `$session_id` | One visit | Shared across same-origin tabs in identified mode; rotates after idle timeout, 24 hours, reset or account change |
| `anonymous_id` / `$device_id` | One browser visitor | Random browser UUID, persisted only in identified mode; not a hardware ID |
| `user_id` / `$user_id` | Application account | Host supplies its immutable account ID after authentication; never use email as the account key |
| `customer_id` / `$customer_id` | Internal customer UUID | Server-derived UUIDv8, scoped to organization, project, environment and account ID; shared across devices |
| `distinct_id` | Event's supplied identity | `user:<user_id>`, otherwise `visitor:<anonymous_id>`; omitted without identity |
| `person_id` | Resolved reporting identity | Existing user/visitor key; eligible pre-login events resolve through visitor links |
| `email` / `$email` | Optional current profile attribute | Explicit identify trait plus SDK and project permission; never a matching key |

A visitor UUID belongs to a browser profile and origin, not a physical device. Different browsers, private browsing, storage clearing and unrelated domains produce separate visitors. Identify the same authenticated account on each device to consolidate activity. No IP matching or fingerprinting is used.

The customer UUID uses the SHA-256 namespace `neksora:customer:v1`, canonical organization/project UUIDs, environment and exact account ID, separated by NUL bytes, with UUIDv8 version/variant bits. The shared Go function and ClickHouse expression implement the same algorithm and are tested against each other. It is an identifier, not an authentication credential. Anonymous mode has no customer UUID.

## Delivered behavior

### SDK lifecycle

- Default anonymous mode has memory-only sessions and no persistent visitor/user identity. It cannot recognize a person across reloads.
- Identified mode persists the visitor, session, and previous-account marker. The marker detects account changes after reload; it does not automatically restore a signed-in user or group. Call `identify()` after authentication resolves on each load.
- Login keeps the current visitor/session and connects pre-login history. Account changes and `reset()` rotate visitor/session and clear group state and unsent events.
- Same-origin tabs coordinate session creation with Web Locks where available. Browsers without Web Locks use shared storage with best-effort coordination; exact concurrent initialization is not guaranteed there.
- Logout in another tab clears account state while preserving collection permission. Explicit withdrawal writes a separate non-identifying denial marker and suppresses queued/future collection in other tabs. Re-enable with `setConsent(true)` after permission is granted.
- Collection and delivery recheck storage state; pending captures cannot reuse a user snapshot after a detected identity-generation change.
- Idle timeout defaults to 30 minutes, with an additional 24-hour session maximum. Engagement heartbeats do not extend an idle session.
- Storage failures fall back to stable in-memory identity. Getters do not allocate identifiers or read identity storage while consent is pending.
- `getSessionId()`, `getAnonymousId()` and `getUserId()` are available on the module client and script command API. Script `flush` now returns its promise.

`reset()` discards unsent events. If a logout event matters, flush it before reset; flush attempts one bounded batch and does not guarantee complete queue delivery. Requests already accepted by the server cannot be recalled by resetting a browser.

### Email policy

Both SDKs support `collectUserEmail: true`, defaulting to false. The project must also enable `allow_identified` and `allow_user_email`.

Only top-level identify `email` is permitted. `$email` is accepted there as an SDK input alias and normalized to `email`; conflicting aliases are rejected. SDKs trim outer whitespace and lowercase the domain while preserving local-part case. Collection validates a bounded address shape and a 254-byte maximum. `email: null` explicitly removes the current profile email; absence and `[REDACTED]` mean no update.

Custom page/track/group and nested emails remain redacted or are rejected by the shared contract. SDK allowlists never override explicit redaction. Ingestion checks project permission and sets trusted envelope metadata. The worker checks both that metadata and current project permission before writing email, so an older accepted envelope cannot bypass a newly disabled policy.

Email updates use `(event timestamp, event UUID)` ordering. Duplicate delivery and out-of-order older identifies cannot overwrite newer profile values. Email does not appear on ordinary event lists. Event inspection redacts email, including nested legacy properties. An explicit admin/owner profile read returns current email and labels it as current, rather than implying it existed at an older event timestamp. Disabling permission hides email and stops new collection; use the privacy deletion workflow to remove previously retained data.

### Conflict handling and customer profiles

PostgreSQL `neksora_identity.customer_profiles` stores the stable customer UUID, account ID, last activity and optional email. `visitor_bindings` records the first account association for a visitor. Both are tenant/project/environment scoped.

The worker serializes identity updates with existing project privacy locks. A later conflicting account keeps its explicit event but loses the other account's visitor/session association and is marked with `context.identity_conflict`. It cannot overwrite the original binding. Historical visitors already associated with multiple account IDs have ambiguous pre-login activity left unassigned by the ClickHouse view.

Raw historical account events immediately obtain the deterministic customer UUID through the new analytical view. PostgreSQL profile rows are populated by newly processed account events; a historical customer with no newly processed events can have an analytical UUID while profile lookup returns 404. This release does not bulk-copy historical data into operational profiles.

Profile writes are idempotent and deterministic even if ClickHouse succeeds before a PostgreSQL commit failure. Existing worker retries finish both stores before acknowledgement. Deletion/suppression applies before identity writes and deletes profile/binding state during cleanup. Profile activity and email each respect the 90-day event-retention limit; default event exports omit profile email. Existing durable suppression markers prevent replay from recreating deleted customers.

Client analytics IDs are not independently verified authentication. They cannot authorize profile reads or administrative merges. The host must supply account IDs from its own authentication state; Node integrations should derive user IDs from server authentication and pass visitor/session context explicitly per call.

### Users directory

Analytics → Users lists resolved user and visitor identities from the last 90 days, with search, pagination, activity counts and first/last seen times. Events without an identity do not create synthetic users. Historical customers remain visible even when no operational profile row exists.

User details show available identify parameters, canonical tracking parameters and the latest 25 events. Event properties remain timestamped snapshots rather than being presented as current profile attributes. Current profile email uses the existing owner/admin read policy and collection permissions; list responses omit email. Pending privacy suppression applies before directory and detail queries.

## Predefined property catalog

Canonical fields stay in the existing v1 envelope and context. Inspection projects their names without duplicating them into every stored custom-properties object. Reserved names supplied as custom properties are rejected by SDKs and collection; legacy collisions cannot override the projection.

| System property | Source |
| --- | --- |
| `$event_id` | `event_id` |
| `$session_id`, `$session_number`, `$session_started_at` | `context.session` |
| `$device_id`, `$user_id`, `$is_identified` | Event visitor/account identity |
| `$customer_id` | Server-resolved customer UUID |
| `distinct_id` | Namespaced event user or visitor ID |
| `$current_url`, `$pathname`, `$referrer` | Sanitized page context |
| `$browser`, `$browser_version`, `$os`, `$os_version`, `$device_type` | Optional device context |
| `$timezone`, `$timezone_offset_minutes` | Optional timezone; offset minutes east of UTC |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` | Optional campaign context |
| `$email` | Separate authorized current-profile response, omitted when unavailable |

`$window_id` is reserved for a later optional tab-identity feature and is not generated in this release. Session IDs are Neksora UUIDs, not a promise of PostHog export compatibility.

## Integration example

```ts
import { createAnalytics } from '@neksora/sdk-web';

const analytics = createAnalytics({
  projectKey: 'pk_example',
  endpoint: 'https://events.example.com/v1/batch',
  mode: 'identified',
  consent: 'pending',
  collectUserEmail: true, // Requires the project's separate permission.
});

// After the host resolves permission and authentication:
analytics.setConsent(true);
if (user) analytics.identify(user.id, { email: user.email });
analytics.track('checkout_started', { cart_id: 'cart_123' });

// On logout; keep the host's logout flow bounded:
analytics.track('logout');
await analytics.flush();
analytics.reset();
```

The Node SDK remains stateless across requests:

```ts
analytics.identify({
  userId: authenticatedUser.id,
  anonymousId: validatedBrowserVisitorId,
  traits: { email: authenticatedUser.email },
});
```

Never attach analytics identity automatically to third-party requests or reuse one browser session for background jobs.

## Backend and dashboard

- `GET .../analytics/events/{event_id}` returns canonical system properties and redacted custom properties, within the authorized project.
- `GET .../analytics/people/{customer_id}` requires owner/admin access and returns the current profile. `$email` is included only when current project policy permits it.
- `GET .../analytics/events?customer_id=<UUID>&...` filters the retained timeline across devices. Existing date bounds, pagination and tenant scoping apply; the UUID filter also works on other analytical reports.
- Live events prioritizes event names and redacted parameter previews. Click an event to see its full parameters and context; identifiers and profile actions stay under collapsed “Technical details”. A single “Filters” popover contains event name, country, device and customer filters. Pagination offers 10, 25, 50 or 100 rows per page with First/Previous/Next controls and visible ranges. It fixes the event time window while paging and pauses auto-refresh on older pages; refreshing returns to the newest page. Existing rows remain visible during updates, with reduced-motion support for row transitions. Delivery receipts and manual event-ID lookup stay under collapsed “Collection diagnostics”.
- Project settings separately enable identity fields and profile email. Disabling identity in the form clears the email toggle.

## Deployment sequence

1. Apply PostgreSQL migration `007_customer_identity.sql` using `npm run ingestion:migrate` and ClickHouse migration `005_customer_identity.sql` using `npm run worker:migrate`.
2. Deploy the compatible worker, ingestion service and backend, then the dashboard. Readiness checks require the new schema.
3. Build/release the SDKs with `npm run build`; update the installed tracker bundle or package version in the host application. No release or production deployment is performed by this source change.
4. Keep default privacy behavior. Enable identified collection only for configured projects. Email additionally requires the project toggle and SDK option.
5. Alternatively, configure email with the admin CLI:

   ```sh
   go -C services/ingestion run ./cmd/admin --action email-policy \
     --project PROJECT_UUID --environment test --allow-user-email=true
   ```

   Identified collection must already be enabled. Use the explicit production environment when changing production policy. Database commands use the repository's configured environment; review its target before running migrations outside disposable tests.

6. Verify page/reload continuity, two devices signing into the same account, account switches, logout/withdrawal across tabs, permitted email removal, and deletion/replay in staging before enabling collection for real traffic.

## Validation and remaining product plan

Regression coverage includes SDK unit tests, real-browser concurrent tabs, Go contract/policy tests, the PostgreSQL + verified-TLS ClickHouse + JetStream pipeline, and backend/dashboard tests. The customer identity integration test checks UUID agreement across stores, pre-login resolution, conflicting bindings, ordered email updates/removal, current-policy enforcement and suppression after deletion.

Run `npm run check`, `npm run test:integration`, `npm run backend:test:integration`, and `npm run dashboard:test`. `test:live:running` is optional verification against an explicitly configured running installation. Migrations here have been exercised against disposable databases; they have not been applied to the user's configured production database.

The following extends this foundation to the complete §5.4 product, in order:

1. **Verified identifier registry:** add authenticated connectors for CRM/account identifiers and a separate identifier-to-customer mapping with provenance. Do not let browser strings authorize linking two distinct account IDs.
2. **Governed corrections:** add role-checked merge/split operations, immutable audit history, conflict-review UI, event reassignment semantics and suppression/export propagation. Until then conflicting browser links are rejected rather than administratively merged.
3. **Customer 360:** add profile search, richer permitted attributes, a paginated full timeline interface, reconciled order/value summaries, lifecycle stages and B2B account associations.
4. **Optional collection expansion:** add tab UUIDs with duplicate-tab handling, explicitly configured cross-domain linking, and a dedicated PostHog export adapter if needed. Do not pass durable identities or emails in tracking URLs.

## Reference behavior

PostHog documents session properties, cross-tab sessions, its default inactivity timeout and session maximum in [Sessions](https://posthog.com/docs/data/sessions). Its custom session-export IDs require UUIDv7 constraints that do not apply to Neksora's internal UUID sessions. PostHog's [identification guide](https://posthog.com/docs/product-analytics/identify) uses `email` as a person property; `$email` here is Neksora's explicit profile alias. The recommendation to use stable authentication IDs and reset on logout follows the [JavaScript SDK guide](https://posthog.com/docs/libraries/js).


## DAU, realtime location and campaign reporting

The reporting flow now includes a server-clock rolling 30-minute report with
unique users, sessions, events, zero-filled minute activity, location and all five
UTM dimensions. Reports polls every 15 seconds and exposes location/UTM filters
shared with historical reports. Select **Daily active users (DAU)** in the chart
for daily resolved identities. Anonymous-mode events have no person identity and
are explicitly excluded from user counts; missing identity/location event counts
are displayed so a zero is distinguishable from no activity.

Campaign collection is now configurable in the installation UI and supported by
the script's `data-collect-campaigns` attribute. It remains opt-in. Location still
requires the collector's City MMDB and correct trusted proxy configuration.
This is implemented and tested in source, with no production deployment or
configuration changes. See [report semantics and activation](docs/analytics-dimensions.md#daily-and-realtime-activity-reports).
