#!/usr/bin/env bash
set -euo pipefail

# Automated daily PostgreSQL backup with gzip compression and 14-day retention.
# Schedule via cron or Cloud Scheduler / GitHub Actions.
#
# Required env:
#   DATABASE_URL      PostgreSQL connection string
# Optional env:
#   BACKUP_DIR        Defaults to ./backups
#   RETENTION_DAYS    Defaults to 14

DB_URL="${DATABASE_URL:?Set DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/mallmaze-${STAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
echo "Creating compressed backup at ${OUT_FILE}..."
pg_dump --no-owner --no-privileges "${DB_URL}" | gzip -9 > "${OUT_FILE}"

echo "Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -name "mallmaze-*.sql.gz" -type f -mtime +"${RETENTION_DAYS}" -delete

echo "Backup complete: $(du -h "${OUT_FILE}" | cut -f1)"
