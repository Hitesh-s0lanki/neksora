# Development checks

Use Node.js 22 or newer. CI tests the SDK on Node 22 and 24, and the hosted demo on Chromium with Node 24.

```sh
npm ci
npx playwright install chromium
npm run check
```

`npm run check` checks JavaScript syntax in scripts, tests, and the demo server; checks TypeScript; builds the ESM SDK, type declarations, and standalone browser bundle; runs all SDK unit tests; and runs the hosted demo regression test in Chromium. Browser tests cover default collection, identification, sessions, navigation, forms, search, ecommerce, downloads, and opt-out behavior. They use an isolated local receiver and browser.

`npm ci` and `npm install` install the tracked `.githooks/pre-push` hook through the `prepare` script. To reinstall it, run `npm run hooks:install`. Existing custom hook paths are preserved and must be integrated manually. On Linux, install Chromium's system dependencies with `npx playwright install --with-deps chromium`.

The hook blocks a push if any check fails. Commit or stash local changes before pushing so checks run against committed source. Push only refs pointing to the checked-out commit; check out another branch before pushing its changes. Ref deletions skip checks. Git hooks are local and can be bypassed, so GitHub checks provide the shared result.

The `Checks` workflow runs on every push, pull request, merge queue, and manual dispatch, including documentation changes. It installs dependencies from the lockfile, uses read-only repository permissions, and cancels older runs for the same event and ref. The final `CI` job fails unless both SDK matrix runs and the Chromium regression pass.

To enforce checks before merging, configure a GitHub ruleset or branch protection for `main`: require pull requests, require the `CI` status check, and require branches to be up to date (or use a merge queue). Adding a workflow alone does not enable branch protection. Select `CI` after the workflow has run at least once. Keep this check name stable when extending the workflow.

Only the currently implemented SDK and demo are checked. Planned ingestion, storage, dashboards, and other roadmap services have no implementation or checks yet.
