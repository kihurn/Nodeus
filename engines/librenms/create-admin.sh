#!/bin/sh
# Create/refresh web user admin; password from ../../.env (LIBRENMS_ADMIN_PASSWORD).
cd "$(dirname "$0")" && set -a && . ../../.env && set +a
docker exec -u librenms -e P="$LIBRENMS_ADMIN_PASSWORD" librenms sh -c 'lnms user:add admin -r admin -e admin@lab.local -p "$P" -n'
