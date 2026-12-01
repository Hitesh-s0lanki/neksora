# Deploy separate service images on Render

For a prototype running ingestion, worker and backend on **one** Render instance,
use the [combined prototype deployment](render-prototype.md) instead. The guide
below retains the independent-service topology.

The application has four independently built images. Build context is always the
repository root (the Go services depend on `packages/contracts`, and the dashboard
uses the root npm lockfile).

| Render service | Image | Command | Health path |
| --- | --- | --- | --- |
| Dashboard web service | `ghcr.io/hitesh-s0lanki/neksora/dashboard:latest` | Image default | `/` |
| Backend private service (or web service) | `ghcr.io/hitesh-s0lanki/neksora/backend:latest` | Image default | `/healthz` |
| Ingestion web service | `ghcr.io/hitesh-s0lanki/neksora/ingestion:latest` | Image default | `/readyz` |
| Analytics background worker | `ghcr.io/hitesh-s0lanki/neksora/worker:latest` | Image default | None (no HTTP server) |

If the repository is transferred or forked, replace `hitesh-s0lanki/neksora` with
the lowercase GitHub owner/repository. All images target `linux/amd64`, as required
by Render. Each image runs as an unprivileged user. Web containers listen on
`0.0.0.0:$PORT` (default `10000`). Do not copy the local `INGESTION_ADDR=127.0.0.1:8080`
into Render; leave that variable unset, or explicitly bind `0.0.0.0`.

## GitHub configuration

Before publishing, add these **repository Actions variables** (Settings → Secrets
and variables → Actions → Variables). They are public build configuration:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Your Clerk publishable key, matching the runtime Clerk secret and backend issuer |
| `NEXT_PUBLIC_APP_URL` | Public HTTPS dashboard origin |
| `NEXT_PUBLIC_COLLECTOR_URL` | Public HTTPS ingestion URL ending in `/v1/batch` |
| `NEXT_PUBLIC_TRACKER_URL` | Public HTTPS URL serving your browser `tracker.js` |

The tracker script still needs its existing static host/CDN; the ingestion API does
not serve the SDK. Next.js embeds `NEXT_PUBLIC_*` values during the build. Changing
them only in Render does not change the built dashboard: update GitHub variables
and rebuild. The four Clerk sign-in/sign-up route/redirect variables use the
repository's `/sign-in`, `/sign-up`, and `/app` defaults in the Dockerfile.

No registry PAT is needed for GitHub Actions: the publish job logs in with
`GITHUB_TOKEN` and `packages: write`. Allow GitHub Actions in the repository/org.
If a GHCR package already exists, ensure this repository has Actions write access
to it. Source labels associate the images with the GitHub repository.

`Checks` now builds and smoke-tests all four containers on branches and pull
requests without publishing or deploying. The required `CI` aggregate includes
container builds and the Node SDK checks.

`Publish service images` runs on pushes to `main`, version tags, and manual runs
on `main`. It runs the complete reusable CI suite before publishing all four
images. A normal main push also runs the standalone Checks workflow; the publish
workflow deliberately has its own check dependency. Publishing is serialized to
avoid competing writes to `latest`.

- Main publishes `latest` and `sha-<full-commit-SHA>`.
- A version tag such as `v0.2.0` publishes `0.2.0` and the commit tag; it does not
  change `latest` or automatically deploy. Tags must match `VERSION` and point to
  a commit merged into `main`.
- Pull requests never log in, push, or call Render. Missing public variables use
  inert example values only for validation builds. Publishing requires all four
  configured variables.
- Published digests appear in each matrix job's summary. Retain deployed images
  in GHCR so restarts and rollbacks can still pull them.

The existing Release workflow continues to publish downloadable archives. The
container workflow independently handles registry publishing for the same tag.

## Render configuration

Create each service with **Existing Image** and the URL in the table. Keep
services in the same region. For private GHCR images, add a registry credential
using your GitHub username and a classic PAT with `read:packages` plus access to
the package (authorize org SSO where required). Alternatively, explicitly make
the packages public. The Actions token is temporary and is not a Render credential.

Set runtime secrets in Render, referencing `.env.example`,
`services/backend/.env.example`, and `apps/dashboard/.env.example` for the full
configuration:

- Dashboard: `CLERK_SECRET_KEY`, `BACKEND_URL` (backend internal URL, including
  its port), and the matching `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. Configure the
  deployed dashboard origin in Clerk.
- Backend: `BACKEND_DATABASE_URL`, `BACKEND_CLERK_ISSUER`,
  and `BACKEND_AUTHORIZED_PARTIES=["https://YOUR-DASHBOARD"]`. Analytics needs
  `BACKEND_CLICKHOUSE_URL` (HTTPS
  interface, usually 8443), database/user/password. AI features need
  `BACKEND_AGENT_API_KEY` or `OPENAI_API_KEY`. Marketing scheduling runs inside
  the backend when configured.
- Ingestion: `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (migration-capable direct
  connection), and production `NATS_URL`/credentials. Optional GeoIP databases and
  credential/CA files must be provided at runtime with absolute paths; they are
  excluded from images. Set trusted proxy CIDRs only when the actual proxy ranges
  are known.
- Worker: `DATABASE_URL`, `NATS_URL`/credentials, `CLICKHOUSE_ADDR` (native TLS,
  usually 9440), `CLICKHOUSE_DATABASE`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`.
  Use the same stream/subject configuration as ingestion.

PostgreSQL, ClickHouse, and NATS JetStream are external infrastructure, not extra
application images. Use managed/existing endpoints or deploy their official
images separately with authentication, TLS and persistent storage. The Compose
files are local/integration infrastructure and are not production Render configs.

### Initialize before first startup

The Go images contain admin executables and all SQL migrations, preserving the
relative paths used by the CLI. Run with the corresponding Render environment
(via pre-deploy commands where supported, or a one-off container with the same
secrets and network access):

1. Ingestion image: `ingestion-admin --action migrate` (all PostgreSQL migrations,
   including the dashboard/backend schema).
2. Worker image: `worker-admin --action migrate` (ClickHouse migrations; requires
   PostgreSQL for its migration lock).
3. Ingestion image: `ingestion-admin --action broker-init`.
4. Worker image: `worker-admin --action broker-init`.
5. Start ingestion, worker, backend, and dashboard.

Set ingestion's pre-deploy command to `ingestion-admin --action migrate` and the
worker's to `worker-admin --action migrate` for subsequent updates. Coordinate
schema changes before rolling out services that require them. On a fresh setup,
complete the initialization steps before enabling all deployment hooks.

When running locally, replace an image's command after its name, for example:

```sh
docker run --rm --env-file /secure/path/ingestion.env \
  ghcr.io/hitesh-s0lanki/neksora/ingestion:latest ingestion-admin --action migrate
```

### Export storage limitation

The current worker writes JSONL export files locally, and the backend downloads
those same files. `WORKER_EXPORT_DIR` and `BACKEND_EXPORT_DIR` both default to
`/var/data/exports` in the images, but **identical paths in separate containers do
not share files**. Render persistent disks cannot be shared between services.
Separate worker/backend disks therefore cannot support export downloads. Before
using exports in this topology, implement shared object storage or a shared
filesystem both processes can access. Ordinary ingestion and analytics do not
depend on export file sharing. A worker disk can preserve its own export files,
but does not solve backend download access; ensure the mount is writable by UID
10001. Do not promise export downloads until shared storage is implemented.

### Optional automatic redeployment

Render image services do not automatically redeploy when GHCR tags change. To
request deployments after all images publish, add these optional **Actions
secrets**, each containing that Render service's full secret deploy hook URL:

- `RENDER_DASHBOARD_DEPLOY_HOOK`
- `RENDER_BACKEND_DEPLOY_HOOK`
- `RENDER_INGESTION_DEPLOY_HOOK`
- `RENDER_WORKER_DEPLOY_HOOK`

Each configured hook runs independently after successful main publishing, with
`imgURL` set to that service's exact commit image. The image repository must match
the Render service's configured repository. Missing hooks skip deployment of that
service. Version tags publish only. A successful hook means Render accepted the
request; monitor Render for readiness and deployment completion. Deployments are
not an atomic four-service rollout.

If you want a separate marketing worker/cron, reuse the backend image with
`python -m neksora_backend.marketing.scheduler` (or add `--once` for a cron job),
and set `BACKEND_MARKETING_SCHEDULER_ENABLED=false` on the API deployment. No
additional Docker image is required. A separate scheduler is not enabled by these
workflows.

## Local verification

```sh
docker build --platform linux/amd64 -f services/ingestion/Dockerfile -t neksora-ingestion .
docker build --platform linux/amd64 -f services/worker/Dockerfile -t neksora-worker .
docker build --platform linux/amd64 -f services/backend/Dockerfile -t neksora-backend .
docker build --platform linux/amd64 -f apps/dashboard/Dockerfile -t neksora-dashboard \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=YOUR_PUBLIC_KEY \
  --build-arg NEXT_PUBLIC_APP_URL=https://YOUR-DASHBOARD \
  --build-arg NEXT_PUBLIC_COLLECTOR_URL=https://YOUR-INGESTION/v1/batch \
  --build-arg NEXT_PUBLIC_TRACKER_URL=https://YOUR-CDN/tracker.js .
```

Credentials, local environment files, databases, and build output are excluded by
`.dockerignore`. Never pass runtime secrets as Docker build arguments.

References: [Render image deployment](https://render.com/docs/deploying-an-image),
[deploy hooks](https://render.com/docs/deploy-hooks),
[persistent disk limitations](https://render.com/docs/disks), and
[GitHub image publishing](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images).
