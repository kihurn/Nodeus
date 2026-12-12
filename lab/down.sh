#!/bin/sh
cd "$(dirname "$0")" && CLAB_LABDIR_BASE="$HOME/clab" sudo -E containerlab destroy -t topology.clab.yml --cleanup
