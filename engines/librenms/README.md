# LibreNMS (official images) against the Containerlab lab

Run all commands inside WSL distro `ideabase-lab`, from this folder.
Needs `../../.env` (LAB_SNMP_RO, LIBRENMS_DB_PASSWORD, LIBRENMS_ADMIN_PASSWORD) and the external network `clab`.

    docker compose --env-file ../../.env up -d     # start; UI http://localhost:8000
    docker compose --env-file ../../.env down      # stop (data kept in volumes; add -v to wipe)

Containers: librenms (172.20.20.40), librenms-dispatcher (172.20.20.41), librenms-db, librenms-redis.

## Devices
Devices are added by IP (no subnet autodiscovery), community read from the container env:

    sh add-devices.sh     # device:add --v2c -c "$LAB_SNMP_RO" for .11 .12 .13, then discover/poll/discover
    sh create-admin.sh    # web user `admin`, password = LIBRENMS_ADMIN_PASSWORD
    sh check.sh           # devices (os/version), LLDP links, recent eventlog

Rediscover one device: `docker exec -u librenms librenms lnms device:discover 172.20.20.13`.
