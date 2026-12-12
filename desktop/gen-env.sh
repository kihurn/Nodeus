#!/bin/sh
# Create ../.env from ../.env.example with fresh random secrets (once). SNMP values you fill in yourself.
cd "$(dirname "$0")/.."
[ -f .env ] && { echo ".env already exists; not touching it"; exit 0; }
umask 077
python3 - <<'PY'
import re, secrets, string
alnum = string.ascii_letters + string.digits
rnd = lambda n, chars=alnum: "".join(secrets.choice(chars) for _ in range(n))
size = {"NETBOX_SECRET_KEY": 64, "NETBOX_API_TOKEN_PEPPER_1": 64}
def fill(m):
    k = m.group(1)
    if k in ("LIBRENMS_API_TOKEN", "LAB_SNMP_RO", "LAB_SSH_PASSWORD"):
        return f"{k}="  # token is created by LibreNMS; lab values unused on the desktop
    if k == "NETBOX_SUPERUSER_API_TOKEN":
        return f"{k}={rnd(40, '0123456789abcdef')}"
    if k == "NETBOX_SUPERUSER_API_KEY":
        return f"{k}={rnd(12)}"
    return f"{k}={rnd(size.get(k, 24))}"
s = re.sub(r"^([A-Z0-9_]+)=change-me$", fill, open(".env.example").read(), flags=re.M)
s += """
# --- Sunway (desktop) ---
NETBOX_SITE=Sunway
# SNMPv2c read-only community, OR the three SNMPv3 values (v3 wins when SNMP_V3_USER is set)
SNMP_RO=
SNMP_V3_USER=
SNMP_V3_AUTH=
SNMP_V3_PRIV=
# SNMP_V3_AUTH_PROTO=SHA  SNMP_V3_PRIV_PROTO=AES
"""
open(".env", "w").write(s)
PY
echo "created .env (mode 600). Now set SNMP_RO or the SNMP_V3_* values in it."
