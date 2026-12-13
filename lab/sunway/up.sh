#!/bin/sh
# Deploy the Sunway simulation (~155 lab switches). Needs data/sunway.json from parse_deck.py.
# Run inside the ideabase-lab WSL distro, after ../up.sh (same image and management network).
set -e
cd "$(dirname "$0")"
set -a; . ../../.env; set +a
export CLAB_LABDIR_BASE="$HOME/clab"
python3 gen_topology.py
docker build -q -t ideabase/labswitch:dev ../node >/dev/null
sudo -E containerlab deploy -t topology.clab.yml --reconfigure --max-workers 16
