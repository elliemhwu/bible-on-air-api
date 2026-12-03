#!/usr/bin/env bash
# Update the site to the newest images on ghcr.io (or the TAG set in .env):
# back up the database, pull, restart. Migrations run when the API starts.
#
#   cd deploy && ./update.sh        # add `sudo` if your user is not in the docker group
#
# Which compose files are used comes from COMPOSE_FILE in .env.
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p backups
backup="backups/boa-db-$(date +%F-%H%M).sql.gz"
echo "→ Backing up the database to deploy/$backup"
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > "$backup"
# Keep the ten newest backups
ls -1t backups/boa-db-*.sql.gz | tail -n +11 | xargs -r rm -f

echo "→ Pulling images"
docker compose pull api web

echo "→ Restarting"
docker compose up -d --no-build

docker image prune -f >/dev/null
docker compose ps --format '{{.Service}}\t{{.Status}}'
echo "Done. Images: $(docker compose images --format '{{.Repository}}:{{.Tag}}' api web 2>/dev/null | tr '\n' ' ')"
