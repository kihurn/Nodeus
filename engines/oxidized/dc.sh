#!/bin/sh
# Render config from ../../.env into .rendered/ (also holds backups; gitignored), then run docker compose. Usage: ./dc.sh up -d | ps | logs | down
set -e
cd "$(dirname "$0")"
set -a; . ../../.env; set +a
mkdir -p .rendered && umask 077
envsubst '$LAB_SSH_PASSWORD $NETBOX_SUPERUSER_API_KEY $NETBOX_SUPERUSER_API_TOKEN' < config.tmpl > .rendered/config
exec docker compose "$@"
