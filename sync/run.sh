#!/bin/sh
# Run the LibreNMS -> NetBox sync with secrets from the repo .env.
cd "$(dirname "$0")"
set -a; . ../.env; set +a
exec python3 librenms_to_netbox.py
