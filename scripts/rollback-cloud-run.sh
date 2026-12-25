#!/usr/bin/env bash
set -euo pipefail

# Automated one-command rollback to the previous healthy Google Cloud Run revision.
# Usage:
#   GCP_PROJECT_ID=my-project ./scripts/rollback-cloud-run.sh

PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-asia-south2}"
SERVICE="${SERVICE_NAME:-mallmaze-api}"

PREV_REV="$(gcloud run revisions list \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --service="${SERVICE}" \
  --format='value(metadata.name)' \
  --sort-by='~metadata.creationTimestamp' \
  --limit=2 | sed -n '2p')"

if [[ -z "${PREV_REV}" ]]; then
  echo "No previous revision found to roll back to."
  exit 1
fi

echo "Rolling back ${SERVICE} to previous revision: ${PREV_REV}..."
gcloud run services update-traffic "${SERVICE}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --to-revisions="${PREV_REV}=100"

echo "Rollback complete. Active revision: ${PREV_REV}"
