#!/bin/sh
# Build the switch image and deploy the lab. Run inside the ideabase-lab WSL distro.
set -e
cd "$(dirname "$0")"
set -a; . ../.env; set +a
# keep containerlab node dirs on the Linux disk: SR Linux needs real file permissions (not /mnt/d)
export CLAB_LABDIR_BASE="$HOME/clab"
docker build -q -t ideabase/labswitch:dev node >/dev/null
sudo -E containerlab deploy -t topology.clab.yml --reconfigure
