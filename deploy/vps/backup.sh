#!/usr/bin/env bash
# Database backup to deploy/vps/backups (keeps the last 14). Run it daily from cron:
#
#   crontab -e
#   30 3 * * * bash /home/ubuntu/Microsite/deploy/vps/backup.sh >/dev/null 2>&1
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p backups
file="backups/microstore-$(date +%Y%m%d-%H%M).sql.gz"
docker compose exec -T mysql sh -c \
  'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines "$MYSQL_DATABASE"' \
  | gzip > "$file"
ls -1t backups/*.sql.gz | tail -n +15 | xargs -r rm --
echo "Saved $file"
