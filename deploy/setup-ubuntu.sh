#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu server (e.g. an Oracle Cloud Always Free VM):
# installs Docker, opens ports 80/443 in the host firewall, and clones both repos
# side by side under ~/boa. Run as the default user (ubuntu), not root:
#
#   curl -fsSL https://raw.githubusercontent.com/elliemhwu/bible-on-air-api/<branch>/deploy/setup-ubuntu.sh | BRANCH=<branch> bash
set -euo pipefail

BRANCH="${BRANCH:-main}"
WEB_BRANCH="${WEB_BRANCH:-$BRANCH}"

# Docker Engine + Compose plugin
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

# Oracle's Ubuntu images ship iptables rules that reject everything but SSH.
# The cloud-side Security List must allow 80/443 as well.
if sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null; then :; else
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  sudo apt-get install -y iptables-persistent >/dev/null 2>&1 || true
  sudo netfilter-persistent save || true
fi

# Small VMs: a swap file keeps the Next.js build from running out of memory
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

mkdir -p ~/boa && cd ~/boa
[ -d bible-on-air-api ] || git clone -b "$BRANCH" https://github.com/elliemhwu/bible-on-air-api.git
[ -d bible-on-air-web ] || git clone -b "$WEB_BRANCH" https://github.com/elliemhwu/bible-on-air-web.git

echo "Done. Log out and back in (docker group), then:"
echo "  cd ~/boa/bible-on-air-api/deploy && cp .env.example .env && nano .env"
echo "  docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build"
