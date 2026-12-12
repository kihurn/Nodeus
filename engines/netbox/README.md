# NetBox (lab)

Official `netboxcommunity/netbox` images (unmodified), based on netbox-docker.

- UI: http://127.0.0.1:8001 (user `admin`); also on clab at 172.20.20.50 (container port 8080)
- Secrets: repo-root `.env` (gitignored), `NETBOX_*` keys; placeholders in `.env.example`
  - `NETBOX_SUPERUSER_PASSWORD` = UI login
  - API (v2 token): `Authorization: Bearer nbt_<NETBOX_SUPERUSER_API_KEY>.<NETBOX_SUPERUSER_API_TOKEN>`

## Run (inside WSL distro `ideabase-lab`)

    ./dc.sh up -d      # first start runs migrations (several minutes; rerun up -d if worker reports unhealthy dependency)
    ./dc.sh ps
    ./dc.sh down       # stop (data kept); `down -v` wipes data
    ./verify.sh        # login + API check + memory

Superuser and token are only created on first DB init.
