# neksora.

Next-generation customer intelligence

neksora. is a customer intelligence platform in development. Product direction: [docs/idea.md](docs/idea.md).

The first component is the [browser JavaScript SDK](packages/sdk-web/README.md), built from TypeScript. It supports a standalone script tag and ESM imports, page views enabled by default with optional consent controls, sessions, engagement time, scroll/link/download/form/search/video measurement, validated ecommerce events, customer identification, batching, and retries. Sensitive-context collectors require opt-in.

```sh
npm install
npm test
npm run demo
```

Open `http://127.0.0.1:3000` to try the tracking script and inspect events received by a local, memory-only demo receiver. Production ingestion and storage are not implemented yet.

See [development checks](CONTRIBUTING.md) for local pre-push validation and GitHub push and PR checks.

Collection is enabled by default. Set `consent: 'pending'` to wait for a consent manager or `consent: false` to disable it. Opt-out and browser privacy signals remain enforced. See the [SDK configuration](packages/sdk-web/README.md#privacy-behavior).
