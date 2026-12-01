# neksora.

Next-generation customer intelligence

neksora. is a customer intelligence platform in development. Its first component is a browser analytics SDK built with TypeScript and available as a hosted script or a local workspace package.

## Current status

- **Available:** Browser SDK, hosted tracking script, local demo, Go ingestion and worker services with PostgreSQL project configuration, durable NATS JetStream messaging, ClickHouse event storage, tests, and build tooling.
- **Available:** Next.js management dashboard with Clerk login and a FastAPI API for single-owner projects, project settings, and collection-key management. See [setup](services/backend/README.md).
- **Planned:** Public hosted ingestion endpoint, advanced event enrichment and session processing, analytics reporting dashboard, customer profiles, and intelligence services.

The hosted script is ready to load into a website. Receiving and storing events requires a compatible ingestion endpoint; neksora does not yet provide a public collection URL or hosted project-key provisioning. The Go ingestion service includes a CLI for provisioning test and production project keys.

## Add the hosted script to your website

The live tracking script is available at:

**[https://neksora.hiteshsolanki4623.workers.dev/tracker.js](https://neksora.hiteshsolanki4623.workers.dev/tracker.js)**

Add the following inside your application's HTML `<head>`, or its equivalent client-side script integration. Initialize it once per page. Use HTTPS or localhost in a modern browser.

```html
<script>
  window.neksora = function () {
    (window.neksora.q = window.neksora.q || []).push(
      Array.from(arguments)
    );
  };

  neksora('init', {
    projectKey: 'YOUR_PUBLIC_PROJECT_KEY',
    endpoint: 'https://YOUR_INGESTION_HOST/v1/batch',
    mode: 'anonymous'
  });
</script>
<script
  async
  src="https://neksora.hiteshsolanki4623.workers.dev/tracker.js"
></script>
```

**Replace the project key and endpoint before using this snippet.** They are placeholders, not working neksora credentials or a live collection service. The endpoint must accept the SDK's batch format; see the [event contract](packages/sdk-web/README.md#ingestion-contract). Never put a server secret in browser code.

The script host serves JavaScript only. It does not collect events: do not use its `/v1/batch` path as your endpoint. Configure your public ingestion URL when that service is deployed; the hosted script URL can stay the same.

Page views and collection start automatically. Anonymous mode is the default: it does not persist visitor identifiers or associate events with a customer. The initial inline function queues commands until the asynchronous script finishes loading.

### Send custom events

Call the tracker after the initialization snippet has run:

```js
neksora('track', 'sign_up', { method: 'email' });
neksora('track', 'product_viewed', { product_id: 'sku-123' });
```

Events are batched and delivered to the configured endpoint. The SDK also supports SPA page views, sessions, engagement, configurable scroll/link/download/form/search/video measurement, validated ecommerce events, and identified-mode customer/account operations. Sensitive-context collectors require explicit configuration. See the [full SDK documentation](packages/sdk-web/README.md) for methods, options, exclusions, and payload limits.

### Optional collection controls

To pause collection while your application resolves a visitor's preference, add `consent: 'pending'` to the initialization options. Then apply the preference:

```js
neksora('setConsent', true);  // Enable collection.
neksora('setConsent', false); // Disable collection and clear local identity.

// Equivalent disable operation:
neksora('optOut');
```

Collection is enabled when `consent` is omitted. Explicit denial and browser Do Not Track / Global Privacy Control signals still block collection. The SDK does not persist the collection preference; your application must reapply it on each page load. Enabling collection is a client configuration setting, not proof of visitor permission. See [privacy behavior](packages/sdk-web/README.md#privacy-behavior).

## Try the live pipeline demo

With ingestion and the worker running, use Node.js 22 or newer:

```sh
npm ci
npm run demo
```

Open **http://127.0.0.1:3000**. The example loads the Cloudflare-hosted tracker,
uses `NEKSORA_TEST_PROJECT_KEY` from your local `.env`, and sends batches directly
to **http://127.0.0.1:8080/v1/batch**. The sample storefront starts tracking automatically in anonymous mode, matching
the sample project's policy. Product browsing, search, bag actions, checkout, and
demo orders generate events through ordinary shopping interactions. There are no
tracking-control buttons. Processed test-project events are available separately
at `http://127.0.0.1:3000/events` for verification.

Database credentials stay on the loopback-only demo server. Only the public
collection key and collector URL are included in the page. The existing sample
project allows `http://127.0.0.1:3000` and `http://localhost:3000`. The server reads
`.env` automatically; deployment environment variables take precedence.

```sh
npm run test:live
```

The opt-in Chromium test loads the actual Cloudflare script, browses a product,
adds it to the bag, completes a demo checkout, and verifies automatic page views
and commerce events through ClickHouse readback. Stop the
interactive demo first so the test can use port 3000. See the [example guide](examples/website-tracking/README.md).

For isolated SDK development without external services, use `npm run demo:memory`.
That mode builds a local script, uses `pk_demo`, and retains only the latest 100
events in memory. It supports the identified-mode examples and is used by normal
browser regression tests. Data disappears when that demo server restarts.

## Build and validate

```sh
npm run build
npm run typecheck
npm test
```

The standalone browser bundle is generated at `packages/sdk-web/dist/tracker.js`. Generated output and dependencies are ignored by Git. The workspace package is `@neksora/sdk-web`; it has not been published to npm.

See [development checks](CONTRIBUTING.md) for browser-test setup, the complete `npm run check` command, local pre-push validation, and GitHub checks.

## Deploy updates to the hosted script

The root [wrangler.json](wrangler.json) configures an assets-only Cloudflare Worker named `neksora`, pins its compatibility date, and publishes `packages/sdk-web/dist`.

Cloudflare Workers Builds settings:

| Setting | Value |
| --- | --- |
| Root directory | Repository root |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

Commit and push script or configuration changes to the connected deployment branch to deploy updates through Cloudflare Builds. After deployment, open the full `/tracker.js` URL to verify delivery. The root Worker URL may return 404 because no homepage is deployed. Hosting the script does not deploy an ingestion server.

## Project documentation

- [Release process and downloadable packages](docs/releases/README.md)
- [Initial pipeline validation and release gaps](docs/phase-one-validation.md)
- [Ingestion service setup and API behavior](services/ingestion/README.md)
- [Worker, ClickHouse setup, and processing guarantees](services/worker/README.md)
- [Product requirements](docs/idea.md)
- [Architecture and proposed repository structure](docs/project-structure.md)
- [Ordered build roadmap](docs/build-roadmap.md)
- [Feature list and individual specifications](docs/features/README.md)
- [Browser SDK reference](packages/sdk-web/README.md)

## Node.js SDK

The local [`@neksora/sdk-node`](packages/sdk-node/README.md) package supports Node.js
22+, JavaScript ESM/CommonJS and TypeScript. It uses authenticated server ingestion
with per-event identities, batching, retries and bounded shutdown. Run
`npm run sdk-node:check` to verify the packed package; see
[Node SDK delivery](docs/node-sdk.md) for setup and publishing prerequisites.
The package has not been published to npm.

For separate Render deployments using GitHub Container Registry images, see the
[Render deployment guide](docs/render-deployment.md).
For ingestion, worker and backend together on one Render application instance,
see the [prototype deployment steps](docs/render-prototype.md).
