# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.26-bookworm AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY packages/contracts/go.mod packages/contracts/go.mod
COPY services/ingestion/go.mod services/ingestion/go.sum services/ingestion/
RUN --mount=type=cache,target=/go/pkg/mod cd services/ingestion && go mod download
COPY packages/contracts/ packages/contracts/
COPY services/ingestion/ services/ingestion/
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    cd services/ingestion && CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/ingestion ./cmd/server && \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/ingestion-admin ./cmd/admin

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app/services/ingestion
COPY --from=build /out/ /usr/local/bin/
COPY databases/postgres/migrations/ /app/databases/postgres/migrations/
COPY --chmod=755 infra/docker/ingestion-entrypoint.sh /usr/local/bin/ingestion-entrypoint
USER 10001:10001
ENV PORT=10000
EXPOSE 10000
ENTRYPOINT ["ingestion-entrypoint"]
CMD ["ingestion"]
