#!/bin/sh
# Run the Nodeus app against the simulated lab. Inside the ideabase-lab WSL distro:
#   sh lab/nodeus.sh up -d --build | ps | logs | down
# Secrets are made on first use and kept in ~/.nodeus-lab, outside the repo.
set -e
cd "$(dirname "$0")/.."
ENV="$HOME/.nodeus-lab/nodeus.env"
if [ ! -f "$ENV" ]; then
  mkdir -p "$(dirname "$ENV")" && umask 077
  rnd() { head -c 32 /dev/urandom | base64; }
  cat > "$ENV" <<EOF
BETTER_AUTH_SECRET=$(rnd)
NODEUS_MASTER_KEY=$(rnd)
NODEUS_WORKER_TOKEN=$(rnd)
BETTER_AUTH_URL=http://localhost:3000
PASSKEY_RP_ID=localhost
EOF
fi
set -a; . ./.env; set +a
export NODEUS_ENV_FILE="$ENV" NODEUS_MGMT_BRIDGE=br-nodeus-lab
export NETBOX_URL=http://172.20.20.50:8080 OXIDIZED_URL=http://172.20.20.60:8888
export NETBOX_TOKEN="nbt_${NETBOX_SUPERUSER_API_KEY}.${NETBOX_SUPERUSER_API_TOKEN}"
exec docker compose -p nodeus-lab --env-file "$ENV" -f docker-compose.yml -f lab/nodeus.yml "$@"
