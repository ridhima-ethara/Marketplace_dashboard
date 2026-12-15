#!/usr/bin/env bash
# Compressed logical backup of the dashboard database. Schedule daily and ship
# the output to encrypted off-host storage (e.g. S3 with SSE-KMS).
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL must be set}"
mkdir -p backups
out="backups/ethara-sourcing-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$out"
echo "backup written: $out"
# Keep the 14 most recent local backups.
ls -1t backups/*.dump | tail -n +15 | xargs -r rm --
