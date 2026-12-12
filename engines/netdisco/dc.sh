#!/bin/sh
# docker compose with secrets from the repo's gitignored .env. Usage: ./dc.sh up -d | ps | logs | down
set -e
cd "$(dirname "$0")"
set -a; . ../../.env; set +a
exec docker compose "$@"
