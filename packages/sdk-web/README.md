# neksora. — Browser Tracking SDK

The neksora. browser SDK provides analytics collection enabled by default, optional consent controls, sessions, engagement time, page views, configurable enhanced measurement, ecommerce validation, bounded in-memory buffering, and batched HTTP delivery. This is our event protocol, not a Google Analytics tag or a GA4-compatible transport.

## Build and try locally

From the repository root, using Node.js 22 or newer:

```sh
npm install
npm run typecheck
npm test
npm run demo
```

Run the isolated real-browser regression test separately:

```sh
npx playwright install chromium
npm run test:browser
# Alternatively, use an installed Google Chrome:
SDK_BROWSER_CHANNEL=chrome npm run test:browser
```

Open `http://127.0.0.1:3000` to see tracking start automatically. The demo displays received event payloads. Its receiver is a local development tool with in-memory storage, not the production ingestion service.

`npm run build` generates:

- `dist/index.js` and declarations: importable ESM package.
- `dist/tracker.js`: standalone browser script, with a source map.

The package has no runtime dependencies. It is a local workspace package and has not been published to npm.

## Naming update

The browser command is now `neksora()` and the workspace package is `@neksora/sdk-web`. Update existing installation snippets, package imports, and consent-manager callbacks together when replacing the script. The previous `rds()` global and `@realtime-data/sdk-web` package name are not aliases.

Rename collection attributes from `data-rds-ignore`, `data-rds-sensitive`, and `data-rds-form` to `data-neksora-ignore`, `data-neksora-sensitive`, and `data-neksora-form` before loading the updated script, so sensitive subtrees remain excluded. Identified-mode visitor/session storage now uses the `neksora:` prefix; previous local demo identities are not migrated, so returning visitors may start a new identity/session after this update.

Browser initialization requires a modern browser with `fetch`, `AbortController`, `TextEncoder`, and `crypto.randomUUID` available in a secure context (HTTPS or localhost). No compatibility polyfills are bundled.

## Script installation

Host `dist/tracker.js` on your own static host or CDN. Replace both example URLs and the public project key:

```html
<script>
  window.neksora = function () {
    (window.neksora.q = window.neksora.q || []).push(Array.from(arguments));
  };
  neksora('init', {
    projectKey: 'pk_your_public_project_key',
    endpoint: 'https://events.example.com/v1/batch',
    mode: 'anonymous'
  });
</script>
<script async src="https://cdn.example.com/tracker.js"></script>
```

Collection starts automatically when `consent` is omitted (default `true`). Calls made before the script loads are queued in order. To wait for a consent manager, explicitly set `consent: 'pending'` in `init`, then call `neksora('setConsent', true)` or `neksora('setConsent', false)` from its callbacks. Pending mode neither collects events nor reads/deletes stored identity; events attempted while paused are discarded. Explicit denial clears prior identity and session state. This SDK does not persist the collection preference: reapply it on every page load, using pending mode while resolving a stored choice. Enabling collection is not evidence that visitor permission was obtained.

For an alternative installation without a command queue:

```html
<script
  defer
  src="https://cdn.example.com/tracker.js"
  data-project-key="pk_your_public_project_key"
  data-endpoint="https://events.example.com/v1/batch"
  data-mode="anonymous"
></script>
```

Add `data-collect-campaigns="true"` to opt into all five standard UTM parameters
(source, medium, campaign, term and content). The default is disabled. The
dashboard installation screen can generate this attribute. Use identified mode
with the project identity policy enabled for DAU and realtime unique-user counts;
anonymous mode has no persistent person identifier. See
[analytics reports and activation](../../docs/analytics-dimensions.md#daily-and-realtime-activity-reports).

This also starts collecting automatically. Call `window.neksora` after the script loads, or use the queue installation above for early calls. Add `data-consent="pending"` to pause until your application enables collection, or `data-consent="denied"` to disable collection and clear previous identity. `data-consent="granted"` explicitly enables collection. Unrecognized attribute values leave collection paused.

The global name is `neksora`. Duplicate inclusions reuse the already installed client; load it once per page to avoid unnecessary downloads. Script-command errors produce a generic console warning; package calls throw for invalid arguments/configuration.

## Package usage

Inside a workspace app, declare `"@neksora/sdk-web": "*"` as a dependency and build the SDK first. The package is ESM-only and must be initialized on the client. Importing it during server rendering is safe.

```ts
import { createAnalytics } from '@neksora/sdk-web';

const analytics = createAnalytics({
  projectKey: 'pk_your_public_project_key',
  endpoint: 'https://events.example.com/v1/batch',
  mode: 'identified',
  collectCampaigns: true,
  collectPageTitle: true,
  collectDeviceInfo: true,
  enhancedMeasurement: {
    scroll: [25, 50, 75, 90],
    outboundClicks: true,
    downloads: true,
    forms: true,
    siteSearch: { parameters: ['q', 'search'] },
    video: true,
  },
  excludePaths: ['/account/private/'],
});

// Collection is already enabled by default.
analytics.track('product_viewed', { product_id: 'sku-123', price: 49, currency: 'USD' });
analytics.identify('internal-customer-123', { plan: 'growth' });
analytics.group('internal-company-456');
await analytics.flush();

// On logout: discard unsent events and clear identity.
analytics.reset();

// On consent withdrawal:
analytics.setConsent(false);

// On app teardown:
analytics.destroy();
```

Use opaque internal IDs. Browser identification is a customer-provided claim; the ingestion/backend services must validate which identity associations they trust.

## Methods

| Method | Behavior |
| --- | --- |
| `track(name, properties?)` | Record a named custom or ecommerce event |
| `page(properties?)` | Record `$pageview` for the current URL |
| `ecommerce(name, properties)` | Validate and record a standard ecommerce event |
| `attachYouTube(player)` | Attach a host-owned YouTube API player; returns a detach function in package usage |
| `identify(userId, traits?)` | Associate a customer; identified mode only |
| `group(groupId, traits?)` | Associate an account; identified mode only |
| `setConsent(boolean)` | Enable collection or purge pending events and identity |
| `optOut()` | Withdraw consent and clear local identity |
| `reset()` | Discard pending events, abort delivery, clear customer/group and visitor ID |
| `flush()` | Attempt one batch; remaining events are scheduled; resolves after the attempt |
| `destroy()` | Stop collection, clear pending events, abort requests, remove listeners |

The script supports the same commands through `neksora('method', ...args)`. `neksora('flush')` is fire-and-forget; use package `flush()` when you need a promise. Delivery failures are reported through diagnostics, not rejected `flush()` promises.

## Privacy behavior

- Both modes collect by default when `consent` is omitted. Explicit `consent: 'pending'` or `false` pauses collection until `setConsent(true)`. DNT and Global Privacy Control continue to block collection.
- Anonymous mode never creates visitor/customer/group identifiers or uses browser storage. Sessions have a random, page-local ID in memory and cannot link separate tabs or reloads. No first/returning visitor classification is claimed. Custom properties still require careful configuration: anonymous mode cannot infer whether arbitrary property values or event names identify a person.
- Identified mode creates a random visitor UUID in project- and endpoint-origin-scoped `localStorage`, on the first event while collection is enabled. Use explicit pending mode when waiting for visitor permission. If storage is blocked, identity works in memory. Session ID, session number, last event activity, and session landing context are also persisted under the same scope. Customer and group IDs remain in memory only. Storage is best effort; simultaneous first events across tabs are not a transactional session coordinator.
- `identify` and `group` do nothing in anonymous mode. Identifying a different known user resets the previous identity and account association.
- Consent withdrawal removes stored visitor and session data, clears unsent events, and aborts in-flight requests. A request already received by the server cannot be recalled; server-side deletion is a separate workflow.
- `reset` discards unsent events deliberately to avoid carrying a prior user's activity into the next identity. Flush before reset when appropriate, but browser delivery is never guaranteed.
- Page and referrer URLs exclude query strings, fragments, and URL credentials. Paths may contain sensitive values; configure application routes accordingly. Document titles require `collectPageTitle: true`; they may contain personal data and must be reviewed by the host application. Form field values, surrounding element text, link text, and complete user-agent strings are never collected automatically.
- UTM collection is disabled by default. Set `collectCampaigns: true` to collect the five standard `utm_*` values. Ensure campaign values contain no personal data. Query-only changes do not create page views unless `trackQueryChanges` is enabled. Site search can still detect configured query parameters independently. `hashRouting: true` enables `#/route` page views and strips hash-route queries; other fragment formats are ignored.
- Common sensitive keys such as email, password, token, phone, card number, and authorization are recursively redacted. `redactKeys` adds names; `propertyAllowlist` restricts top-level custom properties, manual page properties, ecommerce properties, and traits. Built-in collector fields bypass the custom allowlist so measurement does not silently break, but still undergo sensitive-key redaction. Use collector flags and exclusions to restrict automatic collection. Neither can detect all personal information in arbitrary values.
- Properties are snapshotted, limited in depth/length, and JSON-safe. Session replay, arbitrary click autocapture, and input-value capture are outside this SDK.
- Add `data-neksora-ignore` or `data-neksora-sensitive` to a DOM subtree to suppress link, form, and media collectors there. Forms containing password inputs are excluded automatically. Page-level views, engagement, and scroll do not inspect DOM content and are controlled separately.
- `excludePaths` suppresses all collection on exact paths, or path prefixes ending in `/`. Pending delivery attempted while excluded is discarded. SPA transitions out of excluded pages do not expose the excluded URL as the virtual referrer. Identity stays available for later eligible pages. Identified-mode identity removal in another tab suspends this tab until your consent manager explicitly grants consent again. Propagate consent changes through your consent manager for anonymous mode as well.
- Consent withdrawal, reset, excluded-page navigation, and destroy detach YouTube analytics listeners; attach your player again when collection resumes. They do not destroy the host's player or iframe.
- Browser privacy signals are checked at each collection/delivery attempt. Call `optOut`/`setConsent(false)` from your consent manager for immediate identity/queue removal; browser signals are not a substitute for that integration.
- Requests omit cookies and HTTP referrer information. Use a public project write key, never a server secret.

## Delivery and configuration

| Option | Default |
| --- | --- |
| `mode` | `'anonymous'` |
| `consent` | `true` (collection enabled); `'pending'` pauses without touching storage, `false` disables and clears identity |
| `autoPageviews` | `true` |
| `sessionTracking` | `true` |
| `sessionTimeoutMs` | `1800000` (30 minutes) |
| `engagementTracking` | `true` |
| `engagementIntervalMs` | `10000` |
| `engagementIdleTimeoutMs` | `60000` |
| `enhancedMeasurement` | Scroll at 90%, outbound links, downloads |
| `collectPageTitle` / `collectDeviceInfo` | `false` |
| `hashRouting` / `trackQueryChanges` | `false` |
| `excludePaths` | `[]` |
| `collectCampaigns` | `false` |
| `batchSize` | `20` |
| `flushIntervalMs` | `5000` |
| `maxQueueSize` | `500` pending events, plus at most one active batch |
| `maxRetries` | `5` retries after the first attempt |
| `requestTimeoutMs` | `10000` |

The queue survives temporary network loss while the page stays open. It is **memory-only** and does not survive reloads or tab closure. New events are dropped when the pending queue is full. Retry reinsertion also respects that bound. Oversized individual events are dropped. This is best-effort browser collection, not a durable log.

Automatic page views include the initial eligible page, `pushState`, `replaceState`, and `popstate`, deduplicated by origin/path, with optional query-change and hash-route support. SPA referrers use the previous eligible virtual page, rather than repeatedly using the initial document referrer. Set the document title before navigation or use `autoPageviews: false` with manual `page()` after your router finishes updating the title. Manual `page()` always records when allowed. History hooks are shared across SDK instances and removed at teardown.

Requests are capped at 48,000 UTF-8 bytes. Page hide/visibility changes attempt a `fetch` with `keepalive`; browser shutdown and aggregate browser limits can still prevent delivery. Lifecycle delivery attempts one batch.

Network failures, timeouts, HTTP 408/429, and 5xx responses retry with exponential backoff, jitter, and `Retry-After` support. Other HTTP failures drop the batch. Retried events retain their `event_id`; the backend must deduplicate them. `flush()` respects offline status and retry deadlines and does not guarantee successful delivery. Automatic scheduling continues while events remain.

`onDiagnostic` receives `{ code, count, status? }` with `sent`, `retry`, `dropped`, or `storage_unavailable`. It contains no event body or identity. Callback failures do not interrupt the SDK.

## Events and measurement semantics

| Event | Trigger | Important fields |
| --- | --- | --- |
| `$pageview` | Initial eligible page, virtual navigation, manual `page()` | `context.page.url`, `referrer`, optional `title` |
| `first_visit` | First event for a newly generated identified-mode visitor | Visitor ID, session, `visitor_type` |
| `session_start` | First activity without a live session | `context.session.id`, `number`, `started_at`, landing URL/referrer/campaign |
| `user_engagement` | Focused, visible time sampled on heartbeat, blur, hide, navigation, or manual flush | `engagement_time_msec` |
| `scroll` | First observed crossing of each configured depth per virtual page | `percent_scrolled` |
| `click` | External-hostname HTTP(S) link click | Sanitized `link_url`, `link_domain`, `outbound` |
| `file_download` | Click on a recognized file extension or a link with `download` | Sanitized `link_url`, `link_domain`, `file_extension` |
| `form_start` | First focus/input/change or submit on an eligible form per session | `form_id`, sanitized `form_destination` |
| `form_submit` | A form submit event; an attempt, not confirmed backend success | Same structural form metadata |
| `view_search_results` | Configured nonempty query parameter appears or changes | `search_term`, `search_parameter` |
| `video_start` | First native play or attached YouTube playing state per source | Provider, sanitized native URL or YouTube video ID, duration/current time |
| `video_progress` | Position passes 10%, 25%, 50%, 75%, once per source | `video_percent` and media metadata |
| `video_complete` | Native ended event or attached YouTube ended state | `video_percent: 100` and media metadata |
| `$identify` / `$group` | Explicit method calls in identified mode | Opaque customer/account ID and supplied traits |
| Custom events | Explicit `track()` calls | Name and supplied properties |

Session timeout uses event inactivity, not midnight or campaign changes. A session's acquisition context is fixed at session start; event-level campaign context reflects the current URL. Identified-mode sessions can resume across reloads and tabs through storage. `visitor_type: new` lasts for the first known session; later sessions are `returning`. Clearing storage, changing devices, or refusing storage limits visitor recognition. This SDK does not estimate anonymous unique or returning visitors.

Engagement is a duration signal, not a precomputed engaged-session/bounce metric. It counts only visible, focused time and caps idle gaps after `engagementIdleTimeoutMs`. Heartbeats do not start or extend sessions. Hidden/background time is excluded. Short focused intervals may be emitted in milliseconds; these semantics intentionally do not reproduce Google's entire processing model. Set `engagementTracking: false` to disable this collector.

Scroll defaults to `[90]`; custom thresholds must be within 1–100. Short pages fitting entirely in the viewport do not emit scroll events. Outbound classification compares hostnames; subdomains count as outbound. Downloads take precedence over outbound clicks, so one click emits one event. `mailto:`, `tel:`, and non-HTTP(S) URLs are skipped. The collectors do not prevent navigation or form submission. Programmatic submissions that do not dispatch a submit event (including custom fetch-based forms) require explicit application tracking.

Forms, site search, native video, page title, device context, and campaign values require opt-in. Device context reports browser/OS families and available versions, device class, viewport/screen dimensions, pixel ratio and touch support using browser-provided information. Detection is approximate; raw user-agent strings are not sent.

Browser IANA `context.timezone` and `context.timezone_offset_minutes` are collected by default; disable them with `collectTimezone: false`. Offsets are minutes east of UTC. Ingestion adds approximate IP-derived `context.geo` independently. See [event dimensions and identity](../../docs/analytics-dimensions.md) for location setup, unavailable-field statuses, session behavior and correct unique-user queries.

Native video listeners are delegated, so dynamically added videos are covered. Progress measures playback position, not verified watched time. Native seek jumps are not credited as crossed progress thresholds. Source changes reset native milestones. Replay of the same source in the same page instance does not duplicate start/completion. Live/unknown-duration media can emit start/completion but have no percentage milestones.

### YouTube integration

The SDK does not load third-party scripts, create players, or modify playback. Initialize the [YouTube IFrame Player API](https://developers.google.com/youtube/iframe_api_reference) in your application, configure its own consent requirements, then attach an existing ready player after analytics consent:

```ts
// Existing player from your application's YouTube API integration:
analytics.setConsent(true);
const detach = analytics.attachYouTube(player);
// On component teardown:
detach();
```

Script equivalent: `neksora('attachYouTube', player)`. Script commands do not return a detach handle; reset/consent withdrawal/destroy detach listeners. Duplicate attachments to the same player in one client are deduplicated. The adapter uses YouTube's documented global callback-name listener interface and samples position once per second during playback. YouTube integration is covered by an API-contract mock, not a live provider-network test.

### Ecommerce and business events

Ecommerce requires explicit calls after your application confirms the business action. No collector infers revenue from a click or a thank-you URL.

```js
neksora('ecommerce', 'purchase', {
  transaction_id: 'order-123',
  currency: 'USD',
  value: 98,
  items: [{ item_id: 'sku-1', price: 49, quantity: 2 }]
});
neksora('ecommerce', 'refund', {
  transaction_id: 'order-123', currency: 'USD', value: 49,
  items: [{ item_id: 'sku-1', price: 49, quantity: 1 }]
});
neksora('track', 'sign_up', { method: 'password' });
neksora('track', 'generate_lead', { form: 'contact' });
```

Supported ecommerce names: `view_item_list`, `select_item`, `view_item`, `add_to_cart`, `remove_from_cart`, `view_cart`, `add_to_wishlist`, `begin_checkout`, `add_shipping_info`, `add_payment_info`, `purchase`, `refund`, `view_promotion`, `select_promotion`.

Validation requires transaction IDs for purchase/refund, item IDs or names, positive integer quantities, finite nonnegative monetary values, uppercase three-letter currency syntax, and currency when a value is supplied. Currency syntax validation does not verify a code against an external registry. Product arrays are limited to 100 items, matching this SDK's payload bounds. Refunds use positive refunded values. Promotion/refund events can omit items. Custom `track()` remains flexible and does not invoke ecommerce validation. Ensure any custom property allowlist includes all ecommerce fields you need. The server must reconcile transactions and deduplicate purchases/refunds by business identifiers in addition to retry event IDs; repeated helper calls create distinct events.

## Collection coverage and backend boundary

The event catalog is informed by Google's [enhanced measurement](https://support.google.com/analytics/answer/9216061), [session documentation](https://support.google.com/analytics/answer/9191807), and [ecommerce guide](https://developers.google.com/analytics/devguides/collection/ga4/ecommerce). Those references describe Google Analytics. This SDK uses its own naming, consent, identity, and processing semantics; it does not claim exact GA4 parity.

This completes the implemented browser collection scope. Production ingestion, IP-based geography, bot classification, durable deduplication/storage, aggregate users/sessions, engaged sessions/bounce rate, channel grouping, attribution models, funnels, retention, cross-device identity, consent enforcement on the server, advertising integrations, and dashboards require subsequent services. No browser script alone provides that full analytics platform.

## Ingestion contract

The SDK POSTs JSON to the exact configured `endpoint`:

```json
{
  "project_key": "pk_example",
  "sent_at": "2026-11-26T00:00:00.000Z",
  "sdk": { "name": "@neksora/sdk-web", "version": "0.2.0" },
  "events": [{
    "schema_version": 1,
    "event_id": "00000000-0000-4000-8000-000000000000",
    "timestamp": "2026-11-26T00:00:00.000Z",
    "type": "track",
    "name": "product_viewed",
    "mode": "anonymous",
    "consent": { "analytics": true },
    "properties": { "product_id": "sku-123" },
    "context": { "page": { "url": "https://shop.example/products" }, "language": "en-US" }
  }]
}
```

By default, events also include `context.session`; automatic lifecycle events can appear before the first page/custom event. Identified events additionally carry `anonymous_id` and, when set, `user_id` and `group_id`. Traits are sent in `properties` on `$identify`/`$group` events.

The wire field `consent.analytics: true` indicates that client collection was enabled, including by default; it does not prove a visitor explicitly opted in.

The future production receiver must validate project keys, origin eligibility, payload schemas, quotas, consent/mode rules, and project scope. Never trust the browser's fields as authorization. Deduplicate by project and event ID, and return 2xx only after durable acceptance of the entire batch. Partial batch acceptance is not supported by this SDK.

For cross-origin ingestion, handle `OPTIONS` and return appropriate `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods: POST, OPTIONS`, and `Access-Control-Allow-Headers: Content-Type`. Expose `Retry-After` with `Access-Control-Expose-Headers` if used. Add the collector origin to the site's CSP `connect-src` and script host to `script-src`. Endpoints require HTTPS, with HTTP permitted only on localhost/loopback for development.

### Stable customer tracking and profile email

Use the same immutable application account ID in `identify()` on every device.
The worker resolves it to a project-scoped internal customer UUID; the browser's
visitor and session UUIDs remain separate. A previous-account marker detects
account changes after reload, but you must identify again after auth restoration.
Reset on logout. Reset in another tab clears identity without revoking permission;
explicit withdrawal uses a separate non-identifying denial marker. Continuous
sessions have a 24-hour maximum in addition to the idle timeout.

`getSessionId()`, `getAnonymousId()` and `getUserId()` return existing in-memory
values without allocating IDs. With Web Locks, capture is queued asynchronously;
await `flush()` before reading IDs when you need the preceding capture completed.
The script command `neksora('flush')` returns a promise too. Cross-tab session
initialization is best effort on browsers without Web Locks.

Email remains redacted by default. To collect a profile email, initialize with
`collectUserEmail: true`, enable the project's separate **Allow profile email**
permission, and call `identify(user.id, { email: user.email })`. `$email` is also
accepted as an identify-only input alias. `email: null` removes the current value.
Email on ordinary events/nested properties stays redacted; custom system-property
names such as `$session_id` and `$customer_id` are reserved.

See the [tracking delivery plan](../../implementation.md) for migrations,
predefined properties, identity conflicts, privacy boundaries and deployment.
