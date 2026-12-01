# Live pipeline example

Run `npm run demo` from the repository root, then open
**http://127.0.0.1:3000** (or http://localhost:3000). Ingestion, the worker, and the
NATS broker must already be running.

The page loads the current built tracker from `/tracker.js` by default.
Set `SDK_DEMO_SCRIPT_URL=https://neksora.hiteshsolanki4623.workers.dev/tracker.js`
to test the deployed script. The local demo server
reads `.env` and inserts only `NEKSORA_TEST_PROJECT_KEY`, the collector URL, and
the demo mode into the HTML. No database password or server credential is sent
to the browser. Do not open the HTML directly as a file; it needs server-rendered
configuration.

```text
Configured tracker → http://127.0.0.1:8080/v1/batch
                   → JetStream → worker → ClickHouse
                                             ↓
                       local /events readback → page
```

The page is a sample Form & Field storefront. Tracking starts on page load;
there are no enable, disable, manual page-view, or flush buttons. Browse products,
use the search field, add an object to your bag, and complete the sample checkout.
No payment is collected and no real order is placed.

The SDK automatically collects page views, sessions, scroll, engagement,
form interactions, and configured search measurement. The sample application's
commerce hooks translate product views, list views, bag changes, checkout, and
completed demo orders into semantic ecommerce events. Newsletter signup emits a
custom event without sending the email value. Arbitrary business events still
require application integration; installing a script cannot infer an order's
line items or confirmed payment.

The storefront defaults to identified mode so unique visitors and persistent
sessions can be verified. The test project must allow identified collection;
see [dimensions setup](../../docs/analytics-dimensions.md). Set
`SDK_DEMO_PRIVACY_MODE=anonymous` to exercise identity-free collection. The page shows
no project keys, tracking configuration, or developer event panels. For debugging,
open `http://127.0.0.1:3000/events` separately to see the latest 100 processed test
project events from the deduplicated ClickHouse view.

Configuration:

| Variable | Purpose |
| --- | --- |
| `NEKSORA_TEST_PROJECT_KEY` | Existing sample public browser key |
| `NEKSORA_TEST_PROJECT_ID` | Fixed sample project used by server-side readback |
| `SDK_DEMO_INGESTION_URL` | Defaults to `http://127.0.0.1:8080/v1/batch` |
| `SDK_DEMO_PORT` | Defaults to 3000; changed origins must be registered on the project |
| `SDK_DEMO_SCRIPT_URL` | Defaults to `/tracker.js`; set the hosted tracker URL for deployed verification |
| `SDK_DEMO_PRIVACY_MODE` | Defaults to `identified`; also accepts `anonymous` |
| `SDK_DEMO_CLICKHOUSE_HTTP_URL` | Optional HTTPS readback URL; defaults to the configured ClickHouse host on port 8443 |
| `CLICKHOUSE_DATABASE`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` | Readback configuration, used on the server only |

Readback is restricted to the configured project and `test` environment. The server
binds to loopback and rejects cross-site browser requests and unrecognized hosts.
It is a local debugging utility, not a publicly hosted analytics API. The tracker
URL is public; your local collector URL is reachable only on your machine.

Run `npm run test:live` with port 3000 free to verify the configured script,
automatic page views, ordinary product/bag/checkout interactions, worker processing,
and ClickHouse readback. The test creates a sample order and test events. Normal `npm run test:browser` tests
remain independent of external services.

`npm run test:live:running` reuses an already running storefront on port 3000
without stopping it. See [pipeline validation](../../docs/phase-one-validation.md)
for acceptance results and remaining release work.

`npm run demo:memory` explicitly selects the old isolated SDK mode: local script,
`pk_demo`, identified-mode examples, and memory-only events. Live mode does not
silently fall back to this receiver when ingestion or ClickHouse is unavailable.
