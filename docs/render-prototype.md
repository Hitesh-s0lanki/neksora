# Deploy the prototype on one Render application instance

This setup combines ingestion, the analytics worker and the FastAPI backend in
one Docker Web Service. The dashboard remains a separate deployment. PostgreSQL,
ClickHouse and durable NATS JetStream remain external services. It does not run
databases inside the application container.

## 1. Push these changes to GitHub

Commit and push the combined deployment files to the branch you will deploy.
Render will build `infra/docker/prototype/Dockerfile` directly from your source.
The existing GitHub publishing workflow still publishes the four separate images;
you do not need a combined GHCR image or a registry credential for this method.

## 2. Prepare the three infrastructure endpoints

- PostgreSQL: use one database for ingestion, worker lifecycle state and backend.
  Obtain a direct, migration-capable connection as well as the application URL.
- NATS: enable **JetStream**, persistent file storage, and permissions to create
  the stream, consumer and dead-letter stream. Use the provider's authenticated
  TLS URL or credentials file. A plain NATS-only endpoint is insufficient.
- ClickHouse: obtain the native TLS endpoint (usually `host:9440`) for the worker
  and HTTPS endpoint (usually `https://host:8443`) for backend reporting. Confirm
  the actual ports with your provider. The startup worker credentials must be
  permitted to create the database and apply its migrations.

Allow outbound connections from Render in your providers' network access rules.
Do not copy local `localhost` endpoints. Keep these stores durable independently
of the application container. Existing configured hosted services can be reused.

## 3. Create the Render service

Choose **New → Web Service → Git Provider**, connect GitHub and select this repo.

| Render field | Value |
| --- | --- |
| Name | `neksora-prototype` (or another available name) |
| Branch | The branch containing these files |
| Region | Near your external databases and dashboard |
| Language/runtime | Docker |
| Root Directory | Leave empty (repository root) |
| Dockerfile Path | `infra/docker/prototype/Dockerfile` |
| Docker Build Context Directory, if shown | `.` |
| Docker Command | Leave empty; use the image entrypoint |
| Health Check Path | `/readyz` |
| Instance count | One |
| Instance type | Paid, always-running; monitor RAM and resize if necessary |

Do not deploy until the environment in the next step is filled in. A free web
service sleeps after 15 minutes without inbound requests, stopping the bundled
worker too. Its first request after sleep can be delayed or fail SDK delivery.

## 4. Enter runtime environment variables

Use [the environment template](../infra/docker/prototype/render.env.example).
Copy the variable names into Render's Environment tab and replace every placeholder.
Never commit the completed secret values. `BACKEND_AUTHORIZED_PARTIES` must be a
JSON array containing the exact dashboard origin, with no trailing slash. If the
dashboard URL is not known yet, pick its intended custom domain or update this
value after creating the dashboard, then redeploy.

Important mappings:

- `DATABASE_URL` and `BACKEND_DATABASE_URL`: the same PostgreSQL database.
- `DATABASE_URL_UNPOOLED`: the direct connection used by PostgreSQL migrations.
- Worker and backend ClickHouse database names must match. Credentials can be
  separate; the backend only needs the permissions described in its README.
- Use the Clerk Frontend API origin for `BACKEND_CLERK_ISSUER`, not your dashboard
  URL or the Clerk management dashboard URL.
- Keep `PROTOTYPE_AUTO_INIT=true` for this prototype. Initialization runs before
  application processes start: PostgreSQL migrations, ClickHouse migrations,
  ingestion broker initialization, then worker broker initialization. A failed
  step fails deployment. No manual shell command or pre-deploy command is needed.
- The launcher fixes `INGESTION_ADDR` to `127.0.0.1:8080`; only the proxy listens
  publicly on `PORT` (default `10000`). Do not set `PORT` to 8000, 8080 or 8090.
- Optional credential/CA/MMDB files must be uploaded separately and referenced by
  absolute paths. Local files are not copied into the image. GeoIP enrichment
  additionally needs verified trusted proxy configuration; leave proxy CIDRs
  unset until you have established the actual trusted chain. Location reporting
  is not activated by this deployment alone.

Auto-initialization means this prototype container holds migration/broker admin
permissions. For a later production split, run initialization in a controlled
deploy job and set `PROTOTYPE_AUTO_INIT=false` only after initialization succeeds.
The equivalent manual deploy command is `python /app/prototype/launch.py
--initialize-only` (one line).

## 5. Deploy and inspect the logs

Click **Deploy Web Service**. Look for successful PostgreSQL/ClickHouse migration
messages, JetStream initialization, then ingestion, worker, Uvicorn and nginx.
Render should mark `/readyz` healthy after both HTTP services report ready and
the worker is running. This checks worker process liveness, not end-to-end event
processing or a heartbeat; complete the event check in step 7.

If initialization fails, fix the reported endpoint, credentials, access rules or
permissions and redeploy. The launcher does not start a partially initialized
stack. It runs migrations against the databases supplied in Render; verify those
targets before deploying. Database rollbacks are not automatic on image rollback.

## 6. Configure and deploy the dashboard

In your dashboard deployment, set:

```dotenv
BACKEND_URL=https://YOUR-SERVICE.onrender.com
NEXT_PUBLIC_COLLECTOR_URL=https://YOUR-SERVICE.onrender.com/v1/batch
NEXT_PUBLIC_APP_URL=https://YOUR-DASHBOARD-HOST
NEXT_PUBLIC_TRACKER_URL=https://YOUR-TRACKER-HOST/tracker.js
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=YOUR_MATCHING_CLERK_PUBLIC_KEY
CLERK_SECRET_KEY=YOUR_MATCHING_CLERK_SECRET
```

Build/redeploy the dashboard after changing `NEXT_PUBLIC_*`; these values are
embedded during build. If using the existing GHCR dashboard workflow, set its
four public build variables in GitHub Actions before rebuilding, as described in
the [separate deployment guide](render-deployment.md). Otherwise supply them to
the dashboard host's build environment. Configure the dashboard origin and
redirect URLs in Clerk and the same origin in `BACKEND_AUTHORIZED_PARTIES`.

The tracker script remains on its existing static host. This container does not
serve `tracker.js`. Node SDK ingestion uses
`https://YOUR-SERVICE.onrender.com/v1/server/batch` with a server write key.

## 7. Verify the deployed prototype

1. Open `https://YOUR-SERVICE.onrender.com/readyz`; expect `{"status":"ready"}`.
2. Sign in to the dashboard and create/open a project.
3. Add the exact origin of your test website to that project's allowed origins.
4. Install the tracking snippet using the project's public key and the new
   `/v1/batch` collector URL. Deploy the current tracker bundle if needed.
5. Generate a test page view/event. Confirm a successful collection response in
   browser network tools, worker processing in Render logs, and the event in
   dashboard analytics. Check backend reports too.
6. Restart the application and verify that stored events remain in ClickHouse
   and queued events resume processing from JetStream.

## Exports and operational limits

The backend and worker share `/var/data/exports` inside this container, so export
downloads can use the same files. Without a persistent disk these files disappear
on redeploy/restart; PostgreSQL/ClickHouse/JetStream data remains external. If
exports need to persist, attach a paid Render disk and ensure the mounted export
directory is writable by UID/GID `10001:10001` before enabling exports. Both export
environment variables must point to that same writable directory. Do not assume
a new disk automatically inherits the image directory's ownership.

Keep this service at one instance. All processes share resources and restart
together. A process failure terminates the whole container with a nonzero exit;
SIGTERM is forwarded to each process group, with a 20-second shutdown deadline.
Health checks include backend/ingestion dependency readiness and worker process
liveness. A hung worker can require the event-processing check or log monitoring.

## Local build and verification

```sh
docker build --platform linux/amd64 -f infra/docker/prototype/Dockerfile -t neksora-prototype:local .
python3 -m unittest discover -s infra/docker/prototype -p 'test_*.py'
# Includes real nginx routing/shutdown checks with disposable stub services:
docker run --rm --platform linux/amd64 --entrypoint python \
  -v "$PWD/infra/docker/prototype:/checks:ro" neksora-prototype:local \
  -m unittest discover -s /checks -p 'test_*.py'
# Only with a deliberately chosen database environment: startup applies migrations.
docker run --rm --platform linux/amd64 --env-file /secure/path/prototype.env -p 10000:10000 neksora-prototype:local
```

References: [Docker builds](https://render.com/docs/docker),
[web services](https://render.com/docs/web-services),
[free service limits](https://render.com/docs/free),
[persistent disks](https://render.com/docs/disks).
