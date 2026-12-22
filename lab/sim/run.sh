#!/bin/sh
# "Deploy" the simulated switch: put it on the lab network at the address it was given.
# usage: sh lab/sim/run.sh NAME IP < state.json     (inside the ideabase-lab WSL distro)
set -e
cd "$(dirname "$0")/../.."
name=$1 ip=$2 dir="$HOME/.nodeus-lab/$1"
set -a; . ./.env; set +a
mkdir -p "$dir" && cat > "$dir/state.json"
docker rm -f "sim-$name" >/dev/null 2>&1 || true
# ssh2 comes from the collector image, so nothing extra is installed
docker run -d --name "sim-$name" --network clab --ip "$ip" --user 0 --restart unless-stopped \
  -e LAB_SSH_PASSWORD -v "$dir:/data" -v "$PWD/lab/sim:/app/lab-sim:ro" \
  nodeus-worker:local node /app/lab-sim/server.mjs
