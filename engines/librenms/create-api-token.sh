#!/bin/sh
# Create a LibreNMS API token for user admin and store it in ../../.env as LIBRENMS_API_TOKEN (once).
cd "$(dirname "$0")"
grep -q '^LIBRENMS_API_TOKEN=.' ../../.env && { echo "LIBRENMS_API_TOKEN already set"; exit 0; }
out=$(docker exec -u librenms librenms lnms api:token-create admin --name nodeus-sync --no-ansi 2>&1)
tok=$(printf '%s\n' "$out" | grep -oE '[0-9]+\|[A-Za-z0-9]{20,}|[A-Za-z0-9]{32,}' | tail -1)
[ -n "$tok" ] || { echo "could not parse token from: $(printf '%s' "$out" | head -3)"; exit 1; }
sed -i '/^LIBRENMS_API_TOKEN=/d' ../../.env
echo "LIBRENMS_API_TOKEN='$tok'" >> ../../.env   # quoted: token contains |
echo "LIBRENMS_API_TOKEN saved (${#tok} chars)"
