# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY packages/contracts/go.mod packages/contracts/go.mod
COPY services/worker/go.mod services/worker/go.sum services/worker/
RUN --mount=type=cache,target=/go/pkg/mod cd services/worker && go mod download
COPY packages/contracts/ packages/contracts/
COPY services/worker/ services/worker/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    cd services/worker && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/worker ./cmd/worker && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/worker-admin ./cmd/admin

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /var/data/exports && chown -R 10001:10001 /var/data
WORKDIR /app/services/worker
COPY --from=build /out/ /usr/local/bin/
COPY databases/clickhouse/migrations/ /app/databases/clickhouse/migrations/
USER 10001:10001
ENV WORKER_EXPORT_DIR=/var/data/exports
CMD ["worker"]
