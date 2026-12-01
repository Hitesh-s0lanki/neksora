# Node SDK delivery

Implemented on 30 November 2026 (Asia/Kolkata).

The Node client lives at `packages/sdk-node`. Its initial independent package
version is `0.1.0`; browser/service release versions remain separate.
[SDK usage and delivery behavior](../packages/sdk-node/README.md) contains setup,
credential rotation, privacy and shutdown examples.

## Completed

- Authenticated `POST /v1/server/batch` with scoped, expiring and revocable server keys.
- Hash-only key storage and separate public-browser/server authentication paths.
- Server-compatible validation: a page URL is optional and server source is authoritative.
- Optional visitor context/IP; no backend-machine timezone/device/IP inference.
- Raw visitor IP removal before durable publication.
- Existing quotas, diagnostics, suppression and durable broker acceptance.
- Worker/replay support for authoritative server-source envelopes.
- `analytics_events.collection_source` for server/browser reporting.
- ESM and CommonJS builds with TypeScript declarations and no runtime dependencies.
- Per-event identity, batching, stable UUIDs, bounded retries/queues, timeouts and shutdown.
- SDK, authentication, credential lifecycle, type-consumer and full-pipeline tests.
- npm artifact verification, release archives and a manual trusted-publishing workflow.

## Deployment order

1. Apply PostgreSQL migration `006_server_collection_keys.sql`.
2. Apply ClickHouse migration `004_server_source.sql` using `worker:migrate`.
3. Deploy updated workers first; old workers reject the new envelope's `source` field.
4. Deploy updated ingestion with the authenticated endpoint behind HTTPS.
5. Provision an expiring key for a test project and verify a real Node event in ClickHouse.
6. Publish the npm client after npm account configuration, then distribute installation instructions.

The Node endpoint applies project identified-collection policy. An authenticated
key authorizes its configured scope; it does not independently verify the user's
analytics permission or arbitrary application identity claims. Never put server
keys in the browser or use browser-origin spoofing as server authentication.

## npm release prerequisites

The package uses the [MIT License](../packages/sdk-node/LICENSE). Its SPDX metadata,
license file and npm archive are aligned. The code and tarball are available for
local verification.

The owner must have access to the `@neksora` npm scope and configure trusted
publishing for `Hitesh-s0lanki/neksora`, workflow `publish-node-sdk.yml`, with the
matching `npm-publish` environment. Protect that environment with the required
reviewers/release policy. Complete npm's first-package bootstrap if needed before
expecting trusted publishing to work. The workflow requests OIDC publishing and
does not store a long-lived npm token in the repository.

To prepare the exact artifact:

```sh
npm run sdk-node:check
EXPECTED_VERSION=0.1.0 node scripts/verify-node-package.mjs --publish-check
```

After both commands pass, review the verified tarball under `dist/releases/npm`, merge the tested source to
`main`, and run the manual publishing workflow for that exact package version.
Published versions are immutable; increment the Node package and wire SDK version
together for later releases. Application-service deployment is separate from npm
publication. The preparation workflow has not published a package.
