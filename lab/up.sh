#!/bin/sh
# Build the switch image and deploy the lab. Run inside the ideabase-lab WSL distro.
set -e
cd "$(dirname "$0")"
set -a; . ../.env; set +a
docker build -q -t ideabase/labswitch:dev node >/dev/null
sudo -E containerlab deploy -t topology.clab.yml --reconfigure
