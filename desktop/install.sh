#!/bin/sh
# One-time host setup for the Ubuntu desktop: Docker Engine (not Docker Desktop), 4GB swap, checks.
# Run with: sudo sh desktop/install.sh
set -e
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }

# Docker Engine from Docker's apt repository
apt-get update
apt-get install -y ca-certificates curl python3
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
[ -n "$SUDO_USER" ] && usermod -aG docker "$SUDO_USER"   # docker group = root-equivalent; your own machine only

# 4GB swap file as a safety net
if ! swapon --show=NAME --noheadings | grep -q '^/swapfile$'; then
  [ -f /swapfile ] || { fallocate -l 4G /swapfile; chmod 600 /swapfile; mkswap /swapfile; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "--- checks ---"
lsblk -o FSTYPE | grep -q crypto_LUKS && echo "ok   disk encryption (LUKS) found" \
  || echo "WARN no LUKS disk encryption found: the tools will store MAC/IP data and configs on this disk"
ip -4 route | grep -qE '172\.(1[6-9]|2[0-9]|3[01])\.' && echo "WARN host has routes in 172.16.0.0/12; check they don't clash with Docker's 172.17.0.0/16 and 172.20.20.0/24" || true
echo "done. Log out and back in (docker group), then: sh desktop/gen-env.sh"
