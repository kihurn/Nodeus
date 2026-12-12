#!/bin/sh
cd "$(dirname "$0")"
set -a; . ../../.env; set +a
U=http://127.0.0.1:8001
curl -s -o /dev/null -w "login %{http_code}\n" $U/login/
T=$NETBOX_SUPERUSER_API_TOKEN
for h in "Token $T" "Bearer nbt_$NETBOX_SUPERUSER_API_KEY.$T"; do
  echo "fmt: ${h%% *} -> $(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: $h" $U/api/status/)"
done
curl -s -H "Authorization: Bearer nbt_$NETBOX_SUPERUSER_API_KEY.$T" $U/api/status/ | head -c 200; echo
curl -s -H "Authorization: Bearer nbt_$NETBOX_SUPERUSER_API_KEY.$T" $U/api/status/ | head -c 200; echo
docker exec netbox-netbox-1 sh -c 'echo $SUPERUSER_API_TOKEN | wc -c'
ip=$(docker inspect -f '{{.NetworkSettings.Networks.clab.IPAddress}}' netbox-netbox-1); echo clab_ip=$ip
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' | grep '^netbox-'
