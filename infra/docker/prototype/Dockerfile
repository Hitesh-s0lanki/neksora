# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS go-build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY packages/contracts/ packages/contracts/
COPY services/ingestion/ services/ingestion/
COPY services/worker/ services/worker/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    cd services/ingestion && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -o /out/ingestion ./cmd/server && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -o /out/ingestion-admin ./cmd/admin && \
    cd ../worker && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -o /out/worker ./cmd/worker && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -o /out/worker-admin ./cmd/admin

FROM python:3.12-slim-bookworm AS python-build
COPY --from=ghcr.io/astral-sh/uv:0.9.18 /uv /usr/local/bin/uv
WORKDIR /app/services/backend
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY services/backend/pyproject.toml services/backend/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project

FROM python:3.12-slim-bookworm AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends nginx-light ca-certificates tini \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /var/data/exports /app/services/ingestion /app/services/worker \
    && chown -R 10001:10001 /var/data
WORKDIR /app/services/backend
COPY --from=python-build /app/services/backend/.venv .venv
COPY services/backend/neksora_backend/ neksora_backend/
COPY --from=go-build /out/ /usr/local/bin/
COPY databases/ /app/databases/
COPY infra/docker/prototype/launch.py infra/docker/prototype/nginx.conf.template /app/prototype/
ENV PATH="/app/services/backend/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=10000 \
    INGESTION_ADDR=127.0.0.1:8080 \
    WORKER_EXPORT_DIR=/var/data/exports BACKEND_EXPORT_DIR=/var/data/exports \
    PROTOTYPE_AUTO_INIT=true
USER 10001:10001
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=20s --start-period=180s --retries=3 \
    CMD ["python", "/app/prototype/launch.py", "--healthcheck"]
ENTRYPOINT ["/usr/bin/tini", "--", "python", "/app/prototype/launch.py"]
