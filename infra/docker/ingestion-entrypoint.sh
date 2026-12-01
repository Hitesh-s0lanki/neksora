#!/bin/sh
set -eu
export INGESTION_ADDR="${INGESTION_ADDR:-0.0.0.0:${PORT:-10000}}"
exec "$@"
