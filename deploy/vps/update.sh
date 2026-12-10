#!/usr/bin/env bash
# Deploys the latest code: pulls, builds the images one at a time (small servers run out of
# memory building them together), runs migrations and restarts changed services. Data (database,
# uploads, certificates) lives in Docker volumes and is kept. Also used for the first start.
#
#   bash deploy/vps/update.sh
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
for service in migrate api web; do
  echo "==> Building $service"
  docker compose build "$service"
done
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps
