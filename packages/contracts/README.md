# Event contracts

Shared Go wire types and validation used by ingestion and the worker. The JSON
fields remain compatible with `packages/sdk-web/src/types.ts`; no TypeScript API
change is required. Go services reference this local module through `replace`
directives, so each service keeps its own dependency lockfile.

`Batch` is the public browser payload. `Envelope` is the internal broker payload:
version, server-resolved organization/project/environment, original receipt time,
SDK metadata, and events. Collection keys are not forwarded. Broker credentials
and subject permissions must restrict envelope publishing to trusted ingestion
services. Workers must not accept tenant scope from a public HTTP request.

```sh
go -C packages/contracts test ./...
```

Authenticated server batches use the same event schema with optional page context.
Their server-owned envelope has `source: "server"` and each event carries the
collector-owned `context.source: "server"`. Browser validation rejects this marker;
SDK name alone cannot establish provenance. Worker decoding selects server-aware
validation only for a server-source envelope. Raw `client_ip` and bearer credentials
are not part of the durable envelope. Deploy updated workers before enabling the
server endpoint. The body of `/v1/server/batch` contains only `sent_at`, `sdk`, and
`events`; credentials resolve tenant/project/environment scope independently.

## Identity and predefined properties

`identity.go` defines tenant-scoped deterministic customer UUIDv8 derivation,
reserved system-property names and identify-only email validation. `email_allowed`
is trusted collector-to-worker envelope metadata, never a field accepted in a
browser/server SDK batch. SDK email opt-in does not replace project permission.
The worker rechecks policy under the privacy transaction before profile writes.
See [the identity contract and rollout](../../implementation.md).
