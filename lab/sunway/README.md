# Sunway simulation (lab only)

Rebuilds Sunway's switch layout as lab switches, from their (outdated) network deck and CSV exports.
The inputs and everything generated from them stay out of Git (`data/`, `topology.clab.yml`).

Run order, inside the `ideabase-lab` distro, after `../up.sh`:

1. `python3 parse_deck.py <Campus_Network.pptx>`: switches and links into `data/sunway.json`.
   Links the deck does not draw are added and marked `inferred`.
2. `python3 merge_csv.py <switches.csv> <aps.csv>`: real switch names, and the APs per switch.
3. `sh up.sh`: generates `topology.clab.yml` and deploys about 160 switches (about 2GB RAM).
   Spanning tree is on, because the deck has redundant links. Each AP is a static MAC on its own port.

`python3 export_list.py` writes `data/nodeus-import.json`, the switch list the Nodeus setup page loads on a real install.

`sh down.sh` removes the switches.
