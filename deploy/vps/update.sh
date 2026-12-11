#!/usr/bin/env bash
# Deploys the latest code: pulls, builds the images one at a time (small servers run out of
# memory building them together), runs migrations and restarts changed services. Data (database,
# uploads, certificates) lives in Docker volumes and is kept. Also used for the first start.
#
#   bash deploy/vps/update.sh
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
# Servers set up before the staging sign-in endpoint existed get its key once.
if [ -f .env ] && ! grep -q '^STAGING_LOGIN_KEY=' .env; then
  echo "STAGING_LOGIN_KEY=$(openssl rand -hex 24)" >> .env
fi
for service in migrate api web; do
  echo "==> Building $service"
  docker compose build "$service"
done
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps
# shellcheck disable=SC1091
. ./.env
echo
echo "Sign-in link (keep it private):"
echo "  https://app.${ROOT_DOMAIN}/api/staging-login?key=${STAGING_LOGIN_KEY}&go=1"
