#!/usr/bin/env bash
# Prints a one-time dashboard sign-in link (valid 60 s) the way Getorio's SSO would, for the
# staging server until the real Getorio SSO is connected.
#
#   bash deploy/vps/sign-in-link.sh                      # merchant: tenant-demo / owner
#   bash deploy/vps/sign-in-link.sh my-shop ali owner    # another merchant (new tenant)
#   bash deploy/vps/sign-in-link.sh getorio-ops ops-1 platform_admin   # admin panel
set -euo pipefail
cd "$(dirname "$0")"
docker compose run --rm --no-deps migrate pnpm exec tsx scripts/dev-sso-link.ts "$@"
