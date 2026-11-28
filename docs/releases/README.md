# Release process

The project version is recorded in `VERSION`, root `package.json`, SDK
`package.json`, and the SDK's wire version. Release packaging rejects mismatches.

1. Create a `release/vX.Y.Z` branch, update the version and release notes at
   `docs/releases/vX.Y.Z.md`, and open a PR to `main`.
2. Require the aggregate `CI` check. It covers Node 22/24 SDK tests, Chromium UI
   regressions, Go formatting/vet/race tests, shared contracts, workflow lint,
   disposable database/full pipeline integration, and release package smoke tests.
3. Merge only after those checks and required reviews/conversations pass. Never
   bypass a failed check to publish.
4. Tag the merged main commit `vX.Y.Z` and push that tag. Existing tags are immutable;
   do not move `v0.1.0` or any published version.
5. The `Release` workflow checks tag/version agreement and main ancestry, reruns
   the complete reusable CI, builds service archives for Linux/macOS amd64/arm64
   plus the SDK package, verifies archive checksums, and publishes the GitHub release.

Only the final publishing job has `contents: write`. Checkout steps disable
credential persistence, third-party actions are commit-pinned, and the tests need
no repository/cloud secrets. Tags outside main or failed/cancelled/skipped checks
cannot publish a release. A failed publication can be retried from its Actions run;
if a release already exists, inspect it rather than replacing published assets.

Local verification:

```sh
npm run check
npm run test:integration
npm run release:build
node scripts/verify-release.mjs linux amd64
```

The integration command requires Docker Compose, OpenSSL, Go, and Chromium
(`npx playwright install chromium`). It runs PostgreSQL, NATS, and ClickHouse in a
separate disposable Compose project with generated test-only TLS certificates,
tests real database writes and browser delivery, then removes its own containers.
It uses ports 15432, 14223, 19440, 18443, 18081, and 13000; it does not change the
live demo stack or use `.env` credentials. ClickHouse certificate verification
remains enabled; `CLICKHOUSE_TLS_CA_FILE` trusts only the supplied additional CA.

`npm run release:build` defaults to Linux amd64. To build another supported target,
run `npm run build` and `node scripts/package-release.mjs darwin arm64`. Outputs
are ignored under `dist/releases/`. Cross-compiled executables can only be run on
their target OS/architecture; the verifier runs entry points only when compatible.

GitHub release publication is separate from npm publishing and application
deployment. No npm token, database password, or Cloudflare token belongs in a
release archive or test workflow.
