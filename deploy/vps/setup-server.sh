#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu VPS (22.04/24.04, x86_64 or ARM, KVM).
#
#   bash deploy/vps/setup-server.sh
#
# Installs Docker from Ubuntu's own packages, adds swap on small servers, opens ports 80/443, and
# writes deploy/vps/.env (fresh random secrets, free sslip.io domain) and s3.json.
# Safe to re-run: an existing swap file, .env or s3.json is kept.
set -euo pipefail
cd "$(dirname "$0")"
SUDO=""; [ "$(id -u)" -ne 0 ] && SUDO="sudo"

echo "==> Installing Docker"
$SUDO apt-get update -y
DEBIAN_FRONTEND=noninteractive $SUDO apt-get install -y docker.io docker-compose-v2 openssl curl
$SUDO systemctl enable --now docker
[ -n "$SUDO" ] && $SUDO usermod -aG docker "$USER"

# Building the web and API images needs ~3 GB of memory; on a 4 GB server without swap the
# build can be killed. 4 GB of swap makes it safe (only the build uses it).
if [ "$(awk '/SwapTotal/{print $2}' /proc/meminfo)" -lt 1000000 ] && [ ! -f /swapfile ]; then
  echo "==> Adding a 4 GB swap file"
  $SUDO fallocate -l 4G /swapfile
  $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile
  $SUDO swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | $SUDO tee /etc/sysctl.d/99-swap.conf >/dev/null
  $SUDO sysctl -p /etc/sysctl.d/99-swap.conf >/dev/null
fi

echo "==> Opening ports 80 and 443"
if command -v ufw >/dev/null && $SUDO ufw status | grep -q "Status: active"; then
  $SUDO ufw allow 80/tcp
  $SUDO ufw allow 443/tcp
  $SUDO ufw allow 443/udp
elif command -v iptables >/dev/null && $SUDO iptables -S INPUT | grep -qE '^-P INPUT (DROP|REJECT)|-j (REJECT|DROP)'; then
  # Some images (e.g. Oracle Cloud) block everything but SSH with iptables rules.
  for port in 80 443; do
    $SUDO iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null \
      || $SUDO iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
  done
  $SUDO iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null \
    || $SUDO iptables -I INPUT 1 -p udp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null && $SUDO netfilter-persistent save
else
  echo "    No local firewall blocks them. If your provider has a cloud firewall, allow 80/443 there."
fi

rand() { openssl rand -hex "${1:-24}"; }

if [ ! -f .env ]; then
  echo "==> Writing deploy/vps/.env"
  # The server's public IPv4: PUBLIC_IP=1.2.3.4 bash setup-server.sh, else ask a few lookup
  # services (some networks block one or another).
  ip="${PUBLIC_IP:-}"
  for url in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com https://checkip.amazonaws.com; do
    [ -n "$ip" ] && break
    ip="$(curl -4 -fsS --max-time 8 "$url" 2>/dev/null | tr -d '[:space:]')" || ip=""
  done
  if ! [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
    echo "Could not find this server's public IPv4. Run again with it set, e.g.:" >&2
    echo "  PUBLIC_IP=1.2.3.4 bash deploy/vps/setup-server.sh" >&2
    exit 1
  fi
  cat > .env <<EOF
# Created by setup-server.sh. Keep this file private; it is git-ignored.
PUBLIC_IP=${ip}
# Free wildcard DNS: any name under ${ip//./-}.sslip.io points at ${ip}.
# To use your own domain instead, point "app" and "*" A records at the IP and change this line.
ROOT_DOMAIN=${ip//./-}.sslip.io

MYSQL_DATABASE=microstore
MYSQL_USER=microstore
MYSQL_PASSWORD=$(rand)
MYSQL_ROOT_PASSWORD=$(rand)

SESSION_SECRET=$(rand 32)
SSO_SHARED_SECRET=$(rand 32)
REVALIDATE_SECRET=$(rand 24)
# Sign-in link endpoint for the team: https://app.<ROOT_DOMAIN>/api/staging-login?key=<this>
STAGING_LOGIN_KEY=$(rand 24)
S3_ACCESS_KEY=$(rand 10)
S3_SECRET_KEY=$(rand 24)

# AI features: "stub" works without a key. For real AI set COMMAND_LLM=openrouter and
# OPENROUTER_API_KEY (or COMMAND_LLM=anthropic and ANTHROPIC_API_KEY), then: docker compose up -d
COMMAND_LLM=stub
OPENROUTER_API_KEY=
OPENROUTER_MODEL=
ANTHROPIC_API_KEY=

# Optional
SMTP_URL=
SENTRY_DSN=
EOF
  chmod 600 .env
else
  echo "==> deploy/vps/.env already exists, keeping it"
fi

if [ ! -f s3.json ]; then
  # shellcheck disable=SC1091
  set -a && . ./.env && set +a
  cat > s3.json <<EOF
{
  "identities": [
    {
      "name": "microstore",
      "credentials": [{ "accessKey": "${S3_ACCESS_KEY}", "secretKey": "${S3_SECRET_KEY}" }],
      "actions": ["Admin", "Read", "Write", "List", "Tagging"]
    }
  ]
}
EOF
  chmod 644 s3.json
fi

# shellcheck disable=SC1091
. ./.env
echo
[ -n "$SUDO" ] && echo "Log out and back in once (so 'docker' works without sudo)."
echo "Next: bash $(pwd)/update.sh"
echo "Dashboard will be at: https://app.${ROOT_DOMAIN}"
