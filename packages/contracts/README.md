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
