# Development checks

Use Node.js 22 or newer and Go 1.26 or newer. CI tests the SDK on Node 22 and 24, the hosted demo on Chromium with Node 24, and Go ingestion/worker services with race detection.

```sh
npm ci
npx playwright install chromium
npm run check
```

`npm run check` checks JavaScript syntax in scripts, tests, and the demo server; checks TypeScript; builds the ESM SDK, type declarations, and standalone browser bundle; runs all SDK unit tests; and runs the hosted demo regression test in Chromium. Browser tests cover default collection, identification, sessions, navigation, forms, search, ecommerce, downloads, and opt-out behavior. They use an isolated local receiver and browser.

`npm ci` and `npm install` install the tracked `.githooks/pre-push` hook through the `prepare` script. To reinstall it, run `npm run hooks:install`. Existing custom hook paths are preserved and must be integrated manually. On Linux, install Chromium's system dependencies with `npx playwright install --with-deps chromium`.

The hook blocks a push if any check fails. Commit or stash local changes before pushing so checks run against committed source. Push only refs pointing to the checked-out commit; check out another branch before pushing its changes. Ref deletions skip checks. Git hooks are local and can be bypassed, so GitHub checks provide the shared result.

The `Checks` workflow runs on branch pushes, pull requests, merge queues, manual dispatch, and calls from the release workflow, including documentation changes. It installs locked dependencies, uses read-only permissions and pinned actions, and cancels older runs for the same event and ref. The aggregate `CI` job requires every SDK, Chromium, Go, workflow-lint, database/full-pipeline integration, and release-package job to succeed; failures, cancellations, and skips block it.

To enforce checks before merging, configure a GitHub ruleset or branch protection for `main`: require pull requests, require the `CI` status check, and require branches to be up to date (or use a merge queue). Adding a workflow alone does not enable branch protection. Select `CI` after the workflow has run at least once. Keep this check name stable when extending the workflow.

`npm run ingestion:check` runs Go vet and race-enabled ingestion tests. Normal Go tests use an isolated embedded JetStream broker and do not require Docker or database credentials. See [ingestion setup](services/ingestion/README.md) for the opt-in PostgreSQL integration test, migrations, and service commands. The aggregate `CI` job also requires ingestion checks to pass. `npm run worker:check` also checks shared Go contracts, worker configuration, processing order, and broker retry/dead-letter integration. The aggregate `CI` job requires worker checks. ClickHouse cloud integration tests are opt-in and use an isolated disposable database; see [worker setup](services/worker/README.md). The Next.js management dashboard and FastAPI access-control backend have separate checks; see the commands below.

`npm run test:integration` is required in CI and can be run locally with Docker,
OpenSSL, Go, and Chromium. It uses separate disposable PostgreSQL/NATS/ClickHouse
containers, generated test-only TLS certificates, and the built SDK. It does not
use cloud credentials or change the running live demo. Credentialed cloud tests
remain an additional opt-in check.

`npm run release:build` and `node scripts/verify-release.mjs linux amd64` build and
validate the versioned release archives. See [release process](docs/releases/README.md)
for the merge gate, immutable tags, platform packages, checksums, and publishing.
Only the final release publishing job has write permission; normal CI never
publishes or deploys code.

## Dashboard and FastAPI backend

Use Python 3.12+ and uv alongside Node.js. Run `uv sync --directory services/backend --locked`
first. `npm run dashboard:check` checks frontend types, `npm run dashboard:build`
creates the Next.js production build, and `npm run backend:check` runs token-verification
tests (database tests skip without a test URL). `npm run check` includes frontend type
checks and backend tests. `npm run backend:test:integration` additionally creates a
disposable PostgreSQL container and runs the full access-control suite. CI requires
both the dashboard build and full backend database tests. See [configuration and API
reference](services/backend/README.md).
