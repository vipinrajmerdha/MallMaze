#!/usr/bin/env bash
set -euo pipefail

# One-command deploy of MallMaze API to Google Cloud Run (Hyderabad asia-south2)
# Ready for auto-scaling from 1 -> 20+ containers when T-Hub GCP credits land.
#
# Required env vars:
#   GCP_PROJECT_ID   Your Google Cloud project ID
# Optional env vars:
#   GCP_REGION       Defaults to asia-south2 (Hyderabad)
#   SERVICE_NAME     Defaults to mallmaze-api
#   MIN_INSTANCES    Defaults to 1 (zero cold start)
#   MAX_INSTANCES    Defaults to 20 (scales to lakhs of requests)

PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID}"
REGION="${GCP_REGION:-asia-south2}"
SERVICE="${SERVICE_NAME:-mallmaze-api}"
MIN_INST="${MIN_INSTANCES:-1}"
MAX_INST="${MAX_INSTANCES:-20}"

echo "Deploying ${SERVICE} to GCP Cloud Run (${PROJECT_ID} / ${REGION})..."

gcloud builds submit \
  --project="${PROJECT_ID}" \
  --tag="gcr.io/${PROJECT_ID}/${SERVICE}:latest" \
  -f backend/Dockerfile .

gcloud run deploy "${SERVICE}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --platform=managed \
  --image="gcr.io/${PROJECT_ID}/${SERVICE}:latest" \
  --allow-unauthenticated \
  --port=4000 \
  --cpu=2 \
  --memory=2Gi \
  --concurrency=80 \
  --min-instances="${MIN_INST}" \
  --max-instances="${MAX_INST}" \
  --timeout=60 \
  --set-env-vars="NODE_ENV=production,DISABLE_STATIC=true,PG_POOL_MAX=15,OTP_DEV_MODE=false,ALLOW_DEMO_LOGIN=false"

echo "Done. Set API_ORIGIN in Cloudflare Pages -> Settings -> Environment Variables to the Cloud Run URL above."
