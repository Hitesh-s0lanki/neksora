<div align="center">

# neksora.

**Customer intelligence for your websites and applications.**

Collect browser and server events, explore customer activity, and manage your analytics pipeline from one dashboard.

[![Open Source Project](https://img.shields.io/badge/Open%20Source-Project-5145ef?logo=github&logoColor=white)](https://github.com/Hitesh-s0lanki/neksora)
[![GitHub stars](https://img.shields.io/github/stars/Hitesh-s0lanki/neksora?style=flat&logo=github)](https://github.com/Hitesh-s0lanki/neksora/stargazers)
[![Contributions welcome](https://img.shields.io/badge/Contributions-Welcome-2ea44f)](CONTRIBUTING.md)

[Getting started](#getting-started) · [Screenshots](#screenshots) · [Documentation](#documentation) · [Contributing](#contributing)

</div>

![Neksora home page introducing the customer intelligence platform](images/home.png)

## About

Neksora is an open-source customer intelligence project built around an event pipeline you can run yourself. It combines TypeScript SDKs, Go ingestion and processing services, a FastAPI backend, and a Next.js dashboard.

Use it to track website interactions and backend events, inspect activity, and understand how people use your application. PostgreSQL stores project configuration, NATS JetStream buffers accepted events, and ClickHouse powers analytics queries.

**Status:** active development. The repository includes working SDKs, ingestion, processing, analytics reports, project management, and optional AI marketing recommendations. Running the full platform requires your own infrastructure and Clerk configuration. The SDK packages are currently workspace packages and have not been published to npm.

## Features

- **Browser analytics:** automatic page views, SPA navigation, sessions, engagement, custom events, configurable interaction measurement, and ecommerce events.
- **Server analytics:** a Node.js SDK with ESM/CommonJS support, TypeScript declarations, per-event identities, batching, retries, and bounded shutdown.
- **Analytics dashboard:** reports, date ranges, traffic breakdowns, live events, customer activity, and installation diagnostics.
- **Project management:** separate test and production environments, collection keys, allowed origins, collection limits, and identity policies.
- **Customer identity:** project-scoped customer IDs that can connect browser and server activity when identified collection is enabled.
- **Collection controls:** anonymous and identified modes, consent controls, sensitive-field redaction, optional profile email, and data export/deletion workflows.
- **Durable processing:** JetStream acceptance, worker retries, dead-letter handling, and deduplicated ClickHouse queries.
- **AI marketing recommendations:** an optional scheduled analysis, review, and suggestion pipeline with saved evidence. Requires model credentials and the configuration in the [feature guide](docs/marketing-recommendations.md).

## Screenshots

### Analytics dashboard

Explore pageviews, unique users, sessions, engagement, bounce rate, and recent activity.

![Neksora analytics dashboard showing summary metrics and recent activity](images/app.png)

### Project setup

Configure a website's environment, allowed origins, collection rate, and identity permissions.

![Create-project dialog with collection and privacy settings](images/create.png)

### Developer documentation

Follow browser and Node.js integration guides and verify that events reach your project.

![Neksora developer documentation with browser and Node.js SDK installation guides](images/report.png)

## Architecture

```mermaid
flowchart LR
    Browser[Browser SDK] --> Collector[Go ingestion]
    Node[Node.js SDK] --> Collector
    PostgreSQL[(PostgreSQL)] --- Collector
    Collector --> NATS[NATS JetStream]
    NATS --> Worker[Go worker]
    Worker --> ClickHouse[(ClickHouse)]
    Worker --- PostgreSQL
    Dashboard[Next.js dashboard] --> API[FastAPI backend]
    Clerk[Clerk authentication] --- Dashboard
    Clerk --- API
    API --> PostgreSQL
    API --> ClickHouse
```

The collector validates project credentials, event payloads, collection policy, and limits before publishing a batch. It returns acceptance after JetStream acknowledges publication. Workers write events to ClickHouse before acknowledging processing; the dashboard reads analytics through the authenticated backend.

Browser collection keys are public and restricted by project policy and allowed origins. Node.js write keys are server secrets and use the separate authenticated `/v1/server/batch` endpoint.

| Component | Technology | Location |
| --- | --- | --- |
| Dashboard | Next.js, React, TypeScript, Clerk | [`apps/dashboard`](apps/dashboard) |
| Management and analytics API | Python, FastAPI | [`services/backend`](services/backend) |
| Event collector | Go | [`services/ingestion`](services/ingestion) |
| Analytics worker | Go | [`services/worker`](services/worker) |
| Browser SDK | TypeScript | [`packages/sdk-web`](packages/sdk-web) |
| Node.js SDK | TypeScript | [`packages/sdk-node`](packages/sdk-node) |
| Shared event contracts | Go | [`packages/contracts`](packages/contracts) |
| Database migrations | PostgreSQL, ClickHouse SQL | [`databases`](databases) |

## Getting started

### Try the SDK without external services

Use **Node.js 22+** to run the isolated storefront demo. This mode stores the latest 100 events in memory and needs no database, broker, or Clerk account.

```sh
git clone https://github.com/Hitesh-s0lanki/neksora.git
cd neksora
npm ci
npm run demo:memory
```

Open **http://127.0.0.1:3000** and interact with the demo storefront. In-memory events disappear when the server restarts. See the [demo guide](examples/website-tracking/README.md) for the full pipeline mode and event verification.

### Run the full platform

You will need **Node.js 22+**, **Go 1.26+**, **Python 3.12+**, **uv**, **Docker Compose**, PostgreSQL, ClickHouse, and a Clerk application. The local Compose file starts NATS; PostgreSQL and ClickHouse must be configured separately.

Install dependencies:

```sh
npm ci
uv sync --directory services/backend --locked
```

For a fresh checkout, create your local configuration files. Preserve existing files if you have already configured the project.

```sh
cp .env.example .env
cp apps/dashboard/.env.example apps/dashboard/.env.local
cp services/backend/.env.example services/backend/.env
```

Configure PostgreSQL, ClickHouse, and NATS in the root `.env`. Set the dashboard's Clerk keys, and configure `BACKEND_CLERK_ISSUER`, `BACKEND_AUTHORIZED_PARTIES`, and `BACKEND_DATABASE_URL` in the backend environment. The backend and ingestion service must use the same PostgreSQL database. Configure the backend's ClickHouse connection for reports. See the [backend setup](services/backend/README.md) for all settings and database permissions.

Initialize the databases and local broker:

```sh
npm run ingestion:migrate
npm run worker:migrate
docker compose -f infra/compose/ingestion.yml up -d
npm run ingestion:broker-init
npm run worker:broker-init
```

Start each service in a separate terminal:

```sh
npm run worker:start
npm run ingestion:start
npm run backend:dev
npm run dashboard:dev
```

Open **http://localhost:3001/app**, sign in, and create a project. Add your tracked website's exact origin, then use **Install & verify** to generate a public collection key and installation snippet. Configure `NEXT_PUBLIC_COLLECTOR_URL` with the collector URL reachable from that website.

## Track your first event

### Browser

Add this snippet to your website's HTML `<head>`. Replace the key and collector endpoint with your project's values.

```html
<script>
  window.neksora = function () {
    (window.neksora.q = window.neksora.q || []).push(Array.from(arguments));
  };

  neksora('init', {
    projectKey: 'YOUR_PUBLIC_PROJECT_KEY',
    endpoint: 'https://YOUR_INGESTION_HOST/v1/batch',
    mode: 'anonymous'
  });
</script>
<script async src="https://neksora.hiteshsolanki4623.workers.dev/tracker.js"></script>
```

Page views start automatically. Send custom events after initialization:

```js
neksora('track', 'sign_up', { method: 'email' });
neksora('track', 'product_viewed', { product_id: 'sku-123' });
```

The hosted script URL serves JavaScript; it does not provide an event collection service. Use your deployed HTTPS ingestion endpoint. You can also build and serve `packages/sdk-web/dist/tracker.js` yourself with `npm run build`.

Collection is enabled by default. If your application waits for a visitor preference, initialize with `consent: 'pending'`, then call `neksora('setConsent', true)` or `neksora('setConsent', false)`. Reapply the preference on each page load. See the [browser SDK reference](packages/sdk-web/README.md) for privacy behavior, identity, ecommerce, and configuration.

### Node.js

Build the workspace SDK with `npm run build`. Workspace consumers can use `@neksora/sdk-node`; external projects can install a locally generated package archive using the [Node.js SDK guide](packages/sdk-node/README.md#build-and-install-locally).

```js
import { createAnalytics } from '@neksora/sdk-node';

const analytics = createAnalytics({
  writeKey: process.env.NEKSORA_SERVER_WRITE_KEY,
  endpoint: 'https://YOUR_INGESTION_HOST/v1/server/batch'
});

analytics.track({
  event: 'payment_confirmed',
  userId: 'customer-123',
  properties: { value: 49, currency: 'USD' }
});

await analytics.flush();
await analytics.shutdown();
```

Provision a scoped server write key and enable identified collection before sending events with `userId`. Keep that key in your backend environment. See [server collection setup](packages/sdk-node/README.md#configure-server-collection).

## Development

| Command | Purpose |
| --- | --- |
| `npm run build` | Build both SDKs and the standalone browser tracker |
| `npm run typecheck` | Check SDK TypeScript types |
| `npm test` | Run SDK unit tests |
| `npm run test:browser` | Build and run browser regression tests |
| `npm run dashboard:check` | Check dashboard TypeScript types |
| `npm run backend:check` | Run backend tests |
| `npm run ingestion:check` | Run collector vet and race-enabled tests |
| `npm run worker:check` | Run shared contract tests and worker vet/race checks |
| `npm run check` | Run the combined development checks |
| `npm run test:integration` | Run the disposable Docker pipeline integration suite |

Install Chromium with `npx playwright install chromium` before browser tests. The repository's pre-push hook runs `npm run check` against committed source. See [CONTRIBUTING.md](CONTRIBUTING.md) for requirements and CI details.

## Deployment

- [Separate Render services and GitHub Container Registry images](docs/render-deployment.md)
- [Combined Render prototype deployment](docs/render-prototype.md)
- [Pipeline operations, retention, export, deletion, and recovery](docs/pipeline-operations.md)
- [Versioned releases and downloadable packages](docs/releases/README.md)

For tracker hosting, the root [`wrangler.json`](wrangler.json) publishes `packages/sdk-web/dist` to Cloudflare Workers. Build with `npm run build`, then deploy with `npx wrangler deploy`. Tracker hosting and event ingestion are configured separately.

## Documentation

- [Browser SDK reference](packages/sdk-web/README.md)
- [Node.js SDK reference](packages/sdk-node/README.md)
- [Backend, authentication, and analytics API](services/backend/README.md)
- [Ingestion service](services/ingestion/README.md)
- [Worker and ClickHouse storage](services/worker/README.md)
- [Analytics dimensions](docs/analytics-dimensions.md)
- [Customer identity and tracking implementation](implementation.md)
- [AI marketing recommendations](docs/marketing-recommendations.md)
- [Features and specifications](docs/features/README.md)
- [Build roadmap](docs/build-roadmap.md)

## Contributing

Neksora is an **open-source project**, and contributions are welcome. Read the [development guide](CONTRIBUTING.md), [open an issue](https://github.com/Hitesh-s0lanki/neksora/issues) for bugs or feature proposals, or [submit a pull request](https://github.com/Hitesh-s0lanki/neksora/pulls).

If the project is useful to you, [star Neksora on GitHub](https://github.com/Hitesh-s0lanki/neksora).

## Licensing

The Node.js SDK includes an [MIT license](packages/sdk-node/LICENSE). The repository currently has no root license covering the entire platform; consult the maintainer about licensing for the remaining components.
