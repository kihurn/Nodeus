#!/bin/sh
# Build the switch image and deploy the lab. Run inside the ideabase-lab WSL distro.
set -e
cd "$(dirname "$0")"
set -a; . ../.env; set +a
# keep containerlab node dirs on the Linux disk: SR Linux needs real file permissions (not /mnt/d)
export CLAB_LABDIR_BASE="$HOME/clab"
docker build -q -t ideabase/labswitch:dev node >/dev/null
sudo -E containerlab deploy -t topology.clab.yml --reconfigure

# extra logins on srl1 (needs its CLI up)
until docker exec clab-ideabase-srl1 sr_cli "show version" >/dev/null 2>&1; do sleep 2; done
sh ./srl-users.sh >/dev/null
