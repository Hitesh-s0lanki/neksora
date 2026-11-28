# neksora.

Next-generation customer intelligence

neksora. is a customer intelligence platform in development. Its first component is a browser analytics SDK built with TypeScript and available as a hosted script or a local workspace package.

## Current status

- **Available:** Browser SDK, hosted tracking script, local demo, SDK tests, and build tooling.
- **Planned:** Public production ingestion API, durable event storage, analytics dashboard, customer profiles, and intelligence services.

The hosted script is ready to load into a website. Receiving and storing events requires a compatible ingestion endpoint; neksora does not yet provide a public collection URL or production project-key provisioning.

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

## Try the complete local demo

Use Node.js 22 or newer:

```sh
npm ci
npm run demo
```

Open **http://127.0.0.1:3000**. The demo builds and serves a local copy of the script, starts tracking automatically, and shows received events. Its same-origin configuration uses:

```js
neksora('init', {
  projectKey: 'pk_demo',
  endpoint: 'http://127.0.0.1:3000/v1/batch'
});
```

The receiver keeps only the latest 100 events in memory; data disappears on restart. It is bound to localhost and has no production authentication, durable storage, or tenant isolation. This address is for local testing, not external customer websites. The demo includes additional identified-mode and interaction examples.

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

- [Product requirements](docs/idea.md)
- [Architecture and proposed repository structure](docs/project-structure.md)
- [Ordered build roadmap](docs/build-roadmap.md)
- [Feature list and individual specifications](docs/features/README.md)
- [Browser SDK reference](packages/sdk-web/README.md)
