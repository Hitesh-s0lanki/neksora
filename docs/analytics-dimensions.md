# Event dimensions and identity

The SDK sends browser timezone and offset on every collected event by default.
`collectTimezone: false` disables both. Offsets are minutes **east** of UTC
(India is `330`), while event timestamps remain UTC. IANA timezone aliases such as
`Asia/Calcutta` and `Asia/Kolkata` can both be returned by browsers.

With `collectDeviceInfo: true`, device context includes browser/OS families and
available UA versions, mobile/tablet/desktop class, viewport and screen dimensions,
pixel ratio and touch support. These are best-effort browser observations; reduced
user agents cannot reveal exact hardware, Windows editions, or all OS versions.
No raw user-agent string is sent or stored.

## Geographic location

Ingestion resolves approximate country, region and city locally from the request
IP using a City MMDB database. It replaces client-supplied `context.geo` and does
not forward or store the IP. Lookup happens once per batch, without external API
calls. Browser timezone is independent of IP-derived location and is never
replaced with the database's timezone.

```sh
npm run geoip:install
```

This installs the current monthly DB-IP City Lite release in the ignored
`data/geoip/city.mmdb`. A specific month can be passed as `YYYY-MM`.
Set `INGESTION_GEOIP_DB=data/geoip/city.mmdb` in `.env`, then restart ingestion.
Paths are relative to the environment file. MaxMind GeoLite2/GeoIP2 City MMDB
files are also supported. Database opening failures prevent ingestion startup.
After a monthly database refresh, restart ingestion to use the new file.

DB-IP Lite data is supplied by [DB-IP](https://db-ip.com/db/download/ip-to-city-lite)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Pages displaying or using these results must link to
[IP Geolocation by DB-IP](https://db-ip.com). Preserve that attribution when
building analytics dashboards. The source database is approximate and may locate
an ISP/VPN rather than the visitor.

`context.geo.status` is one of `resolved`, `private_ip`, `not_configured`,
`not_found`, or `lookup_failed`. Country/city are omitted when unavailable.
Loopback traffic correctly reports `private_ip`; a local demo cannot determine a
visitor's public location from `127.0.0.1`.

When a reverse proxy is used, set `INGESTION_TRUSTED_PROXY_CIDRS` to its explicit
socket-peer networks. The proxy must append/replace `X-Forwarded-For` correctly.
The collector walks the chain right to left and stops at the first untrusted hop.
Untrusted direct clients' forwarded headers are ignored. Empty configuration trusts
no proxy; default-route CIDRs are rejected. Configure network access so clients
cannot bypass a trusted proxy. Raw proxy headers are never persisted.

## Visitors, users and sessions

The SDK's default mode remains `anonymous`: it has no persistent visitor/user
identifier and uses memory-only sessions. Anonymous events cannot establish unique
people across reloads. Identified mode stores a random, project/collector-scoped
visitor UUID after collection is enabled. Blocked local storage falls back to an
in-memory UUID. Sessions resume across reloads/tabs and roll after 30 idle minutes
by default, with a 24-hour hard maximum. The SDK emits session ID, ordinal, start time, landing page and available
acquisition fields. Engagement events retain the session and visitor classification.

Call `identify(applicationUserID)` after authentication resolves on each page load.
Call `reset()` on logout/account changes. Authentication remains the host's
responsibility; client analytics IDs are not proof of authentication. The SDK persists a previous-account marker to detect account switches after reload,
but does not automatically restore a signed-in user or group. Browser visitor IDs bridge pre-login
and later identified history through the database identity view.

Identified events require the project's collection policy. Provision with
`--allow-identified=true`, or explicitly change an existing test project:

```sh
go -C services/ingestion run ./cmd/admin --action identity-policy \
  --project PROJECT_UUID --environment test --allow-identified=true
```

The update requires an existing project in the selected environment and an explicit
boolean flag. Production changes require `--environment production`.
The local storefront uses `SDK_DEMO_PRIVACY_MODE=identified`; use `anonymous` to
exercise the identity-free path. DNT, GPC, consent withdrawal and reset behavior
continue to apply.

## Storage and counting

Apply the additive ClickHouse migration with `npm run worker:migrate`.
Raw context remains intact. The deduplicated `analytics_events` view exposes device,
timezone, geo and session fields alongside a nullable `person_id`. `identity_links`
resolves visitor-to-user links independently within organization, project and
environment. Multiple browser visitors linked to the same application user count
as one person, including their pre-login events. Missing IDs remain NULL.

```sql
SELECT count() AS events,
       uniqExact(person_id) AS unique_users,
       uniqExact(session_id) AS sessions
FROM neksora.analytics_events
WHERE organization_id = {organization_id:UUID}
  AND project_id = {project_id:UUID}
  AND environment = 'production';
```

Always scope queries to the authorized organization, project and environment.
`uniqExact` skips NULL identities/sessions. Avoid `countDistinct(user_id)` or
counting raw rows: empty IDs and delivery retries would distort those metrics.
Session IDs cannot reconstruct anonymous sessions across reloads. Historical identity links leave ambiguous multi-account visitor history unassigned.
New worker writes preserve the first committed visitor/account binding and detach
conflicting events from that visitor/session. The host must still reset on logout
and identify after authentication resolves.

## Verification

`npm run check` covers SDK semantics, contract validation, ingestion, processing,
retry handling and browser regressions. `npm run test:integration` creates disposable
PostgreSQL, JetStream and verified-TLS ClickHouse services and verifies browser
payload preservation, reload continuity, dimension extraction, identity linking,
retry deduplication and scope separation.

With the normal ingestion, worker and storefront running,
`npm run test:live:running` verifies the configured script against the actual
ClickHouse readback. Set `SDK_DEMO_SCRIPT_URL` to the hosted tracker URL and restart
the storefront to verify a deployed release. By default it uses `/tracker.js` from
the local build so local changes can be tested before publishing the hosted bundle.

A real installed database can be checked without external lookup requests:

```sh
INGESTION_GEOIP_TEST=1 go -C services/ingestion test ./internal/geolocation \
  -run TestCityDatabaseIntegration -v
```

The [`sessions` view and lifecycle operations](pipeline-operations.md) now provide
server-side session aggregation, event expiry, durable export/deletion jobs,
source cleanup and guarded dead-letter replay. Analytics views remain derived from
retained events so deletion and expiry are reflected in user/session metrics.

## Customer UUIDs and profile email

The [tracking implementation](../implementation.md) adds a stable, tenant-scoped
`customer_id` UUID to analytical events resolved to an account. It stays the same
across devices with the same application account ID, and is distinct from the
browser visitor and session UUIDs. Profile email is opt-in at both SDK and project
level, is never an identity matching key, and is visible only through an explicit
admin/owner profile read. Apply PostgreSQL migration 007 and ClickHouse migration
005 before deploying the new services. Existing applied migrations are unchanged.

Identified-mode consent withdrawal retains only a non-identifying denial marker
in scoped localStorage after clearing identity/session state. Ordinary logout
preserves permission and rotates identity across tabs. Web Locks serialize normal
cross-tab session creation where available; fallback coordination is best effort.

## Daily and realtime activity reports

The Reports chart's **Daily active users (DAU)** metric is `uniqExact(person_id)`
per day in the selected chart timezone. An active user has at least one retained
recorded event; this does not implement GA4's engaged-user eligibility rules.
The summary's unique users are distinct across the entire selected period, not
summed DAU. Anonymous mode deliberately has no person identity and therefore
contributes events and sessions, not unique-user counts. Use consent-enabled
identified mode and allow identity collection in the project to count browser
visitors; call `identify` after authentication to consolidate devices.

`GET .../analytics/realtime?environment=test` uses the server's exact rolling
30-minute window, regardless of supplied report dates. It returns totals,
zero-filled per-minute buckets (including the two partial edge minutes), the top
100 country/region/city and five-UTM combinations, and counts of events without
identity or resolved location. The dashboard polls after each completed request,
with a 15-second delay, and labels failed refreshes. Users appearing in multiple
minutes or breakdown rows overlap; never sum those unique-user counts. Events
use their occurrence timestamp and become visible after worker processing.
Future timestamps and activity older than the rolling window are excluded.

All analytical reports accept exact-match `source`, `medium`, `campaign`, `term`,
`content`, `country`, `region`, and `city` filters alongside existing filters.
UTM dimensions use session landing attribution when a session exists, otherwise
explicit event campaign context; later campaign URLs do not overwrite the
session's original acquisition. Empty values mean no captured attribution.

The installation screen now offers **Collect UTM campaign parameters** and emits
`data-collect-campaigns="true"` when enabled. This is opt-in; existing trackers
retain their privacy defaults. NPM integrations use `collectCampaigns: true`.
Deploy the new backend and dashboard, rebuild/release the browser bundle, and
update the website snippet to enable campaigns. Existing discarded UTMs cannot
be reconstructed. Configure the ingestion City MMDB and trusted proxy CIDRs as
above for public visitor location. No additional database migration is needed
beyond the tracking foundation's existing migrations.

Verification includes attribute-based browser boot and session attribution,
parameterized and authorized reports, real ClickHouse deduplication and rolling
window tests, geographic/UTM filtering, and dashboard interaction tests. Use
`npm run backend:test:integration`, `npm run dashboard:test`,
`npm run test --workspace @neksora/sdk-web`, and `npm run test:integration`.
