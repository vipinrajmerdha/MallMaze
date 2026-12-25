# MallMaze — Complete Post-Approval & Production Launch Checklist (`needtodo.md`)

> Everything in the codebase is already built, tested (`9/9` Jest suites, `47/47` tests, ESLint `0`), and live on **`https://mallmaze.pages.dev`** (Cloudflare Pages CDN + R2 + Render + PostgreSQL, commit `1566f38`).
>
> Use this checklist to complete every remaining external setup, **T-Hub Outpost** activation, **Google Cloud** scale-up, and **launch verification** step without missing anything.

---

## 1. T-Hub Outpost Partner Credits to Claim (In Priority Order)

- [ ] **Google Cloud ($2,000 co-working / up to $25,000 programme credits)**
  - URL: https://outpost.t-hub.co/offers/google-cloud-t-hub-startup-offer
  - Use for: **Cloud Run** (`asia-south2` Hyderabad), **Cloud SQL for PostgreSQL** (HA + read replica + PostGIS), **Memorystore Redis**, **Secret Manager**, and **Cloud Scheduler**.
- [ ] **MSG91 (6 months free SMS + WhatsApp + Email)**
  - URL: https://outpost.t-hub.co/offers/msg91-t-hub-startup-offer
  - Use for: Real Indian **DLT-approved SMS OTP**, WhatsApp order updates, and email notifications.
- [ ] **GitHub Enterprise (Year 1 free)**
  - URL: https://outpost.t-hub.co/offers/github-t-hub-startup-offer
  - Use for: Branch protection, Advanced Security, secret scanning, and CI/CD minutes for `.github/workflows/ci.yml`.
- [ ] **Bugmagnets (1 month free QA)**
  - URL: https://outpost.t-hub.co/offers/bugmagnets-t-hub-startup-offer
  - Use for: Full QA sign-off across checkout, Scan & Go, reservations, store registration, POS, and mobile viewports before mentor review.
- [ ] **HDFC or ICICI Zero-Balance Current Account**
  - HDFC: https://outpost.t-hub.co/offers/hdfc-bank-t-hub-startup-offer
  - ICICI: https://outpost.t-hub.co/offers/icici-bank-limited-t-hub-startup-offer
  - Use for: Live **Razorpay Route** merchant payouts & GST compliance.
- [ ] **Exotel (₹6,000 credits)** *(optional for rider/store privacy)*
  - URL: https://outpost.t-hub.co/offers/exotel-t-hub-startup-offer
  - Use for: Masked calling between shopper ↔ rider ↔ store.
- [ ] **T-Edge + Resolute4IP** *(legal & IP)*
  - T-Edge: https://outpost.t-hub.co/offers/t-edge-t-hub-startup-offer
  - Resolute4IP: https://outpost.t-hub.co/offers/resolute4ip-t-hub-startup-offer
  - Use for: `MallMaze` trademark, merchant terms, refund policy, and privacy policy.
- [ ] **Cloud Admiral (free cost assessment)**
  - URL: https://outpost.t-hub.co/offers/cloud-admiral-t-hub-startup-offer
  - Use for: Reviewing unit economics (cost per 10k users) before presenting to T-Hub mentors.
- [ ] **Keep in reserve (do NOT split infra on Day 1):**
  - AWS Activate (up to $10,000): https://outpost.t-hub.co/offers/amazon-web-services-t-hub-startup-offer
  - DigitalOcean Hatch ($5,000): https://outpost.t-hub.co/offers/digitalocean-hatch-t-hub-startup-offer

---

## 2. Optional Free-Tier Upgrades You Can Turn On *Today* (Before T-Hub Approves)

- [ ] **Upstash Redis (shared cache, distributed rate limiting, cross-instance SSE)**
  1. Create a free Redis database on Upstash (region: Mumbai / `ap-south-1`).
  2. Add these 2 variables to Render Dashboard → `mallmaze-h0nr` → Environment (and later GCP Secret Manager):
     - `UPSTASH_REDIS_REST_URL`
     - `UPSTASH_REDIS_REST_TOKEN`
  3. Verify `GET https://mallmaze.pages.dev/api/ready` shows `"backend": "upstash-redis"`.
- [ ] **Sentry (instant crash & 500 error alerts)**
  1. Create a free Node.js project on Sentry.
  2. Add `SENTRY_DSN` to Render Environment (and later GCP Secret Manager).
  3. Confirm alerts go to your email / Slack.
- [ ] **Google OAuth origin update**
  - In Google Cloud Console → APIs & Services → Credentials → your OAuth 2.0 Client ID:
    - Add `https://mallmaze.pages.dev` (and later `https://mallmaze.in`) to **Authorized JavaScript origins** so **Continue with Google** works on Cloudflare Pages too.
- [ ] **Compress & move `mall-hero-video.mp4` (35.84 MB) to Cloudflare R2**
  1. Install FFmpeg once on Windows: `winget install Gyan.FFmpeg`
  2. Trim to the single best hero clip & compress to **~5–8 MB** muted fast-start MP4.
  3. Upload to R2 bucket **`mallmaze-media`** and point `index.html` `<source>` directly to `https://pub-ecf43ec0cb36429e8e68faaccd320592.r2.dev/...` (or `https://media.mallmaze.in/...`).
  4. Removes the last large asset proxy from Render.

---

## 3. Custom Domain & Cloudflare Finalization

- [ ] **Purchase custom domain** (e.g. `mallmaze.in` or `mallmaze.com`).
- [ ] **Add domain to Cloudflare** (`DNS`, `SSL/TLS Full (Strict)`, `Bot Fight Mode`, `Brotli`, `HTTP/3`).
- [ ] **Attach custom domain to Cloudflare Pages project `mallmaze`** (`mallmaze.in`, `www.mallmaze.in`).
- [ ] **Attach custom domain to R2 bucket `mallmaze-media`** (`media.mallmaze.in`) and update `R2_PUBLIC_URL=https://media.mallmaze.in`.
- [ ] **Set Cloudflare WAF / Rate-Limiting rule** on `/api/auth/otp/request` to block OTP/SMS pumping bots.

---

## 4. After Google Cloud Credits Are Approved — Production Scale Deployment

- [ ] **Create GCP project** linked to your T-Hub billing account (`asia-south2` — Hyderabad).
- [ ] **Enable APIs:** Cloud Run, Cloud Build, Cloud SQL Admin, Memorystore Redis, Secret Manager, Cloud Scheduler.
- [ ] **Provision Cloud SQL for PostgreSQL 16 (with PostGIS & PgBouncer)**
  - Run `backend/src/db/schema-production.sql` on Cloud SQL (creates `users`, `sessions`, `stores`, `products`, `idempotency_keys`, `orders`, `order_items`, `reservations`, `stock_events`, `audit_logs`, PostGIS geo index, trigram fuzzy search indexes, and `CHECK (stock_count >= 0)`).
  - Enable **automated daily backups + Point-in-Time Recovery (PITR)**.
  - Add a **Read Replica** when browsing traffic grows.
  - Migrate existing stores/products/users from current PostgreSQL/Supabase.
  - *(Backup script ready at `scripts/backup-postgres.sh` if self-managing backups via cron/Cloud Scheduler.)*
- [ ] **Migrate live routes off `app_state` JSONB blob to direct SQL queries**
  - Switch checkout, reservations, Scan & Go, and returns in `backend/server.js` to call `backend/src/db/orders-repo.js` (`createOrderAtomic()`, `cancelOrderAndRestoreStock()`) and `backend/src/db/inventory.js` (`deductStockAtomic()`, `deductCartAtomic()`) directly against Cloud SQL.
- [ ] **Store all secrets in GCP Secret Manager** (never commit to git):
  - `DATABASE_URL` (Cloud SQL pooled URL)
  - `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or Memorystore Redis URL)
  - `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_PUBLIC_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  - `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` (and webhook token if used)
  - `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_SENDER_ID`
  - `EMAIL_OTP_WEBHOOK_URL` (or `RESEND_API_KEY` / `BREVO_API_KEY` / `SMTP_*`)
  - `GOOGLE_CLIENT_ID`, `JWT_SECRET` / session secret
  - `SENTRY_DSN`
  - `OTP_DEV_MODE=false`, `ALLOW_DEMO_LOGIN=false`, `DISABLE_STATIC=true`
- [ ] **Deploy `backend/Dockerfile` to Google Cloud Run (`asia-south2`)**
  - Run: `GCP_PROJECT_ID=<your-project-id> bash scripts/deploy-gcp-cloud-run.sh`
  - Auto-scales **`1 → 20` containers** (`2 vCPU`, `2Gi RAM`, `concurrency=80`, `min-instances=1` for zero cold start).
- [ ] **Switch Cloudflare Pages to Cloud Run**
  - Cloudflare Dashboard → Workers & Pages → `mallmaze` → Settings → Environment variables:
    - Set `API_ORIGIN` = `<your Cloud Run URL>` (or `https://api.mallmaze.in`).
  - Redeploy Pages once — **zero frontend code changes required**.
- [ ] **Verify automated rollback script**
  - Keep `scripts/rollback-cloud-run.sh` ready for 1-command rollback to the previous healthy Cloud Run revision.
- [ ] **Set up uptime alerts & monitoring**
  - Monitor `GET /api/health` and `GET /api/ready` every 1 minute (UptimeRobot / BetterStack / GCP Uptime Checks).
  - Track `latency.p95_ms`, `latency.error_rate`, `breakers.supabase.state`, `breakers.sms_otp.state`, and `cache.hits` on `GET /api/metrics`.

---

## 5. After MSG91 Approval — Live Indian SMS OTP & WhatsApp Alerts

- [ ] Complete **DLT registration** (Entity ID, Header/Sender ID e.g. `MLLMZE`, OTP template approval).
- [ ] Add to Render / GCP Secret Manager:
  - `MSG91_AUTH_KEY`
  - `MSG91_TEMPLATE_ID`
  - `MSG91_SENDER_ID=MLLMZE`
- [ ] Verify `GET /api/ready` shows `"sms_msg91": { "configured": true }`.
- [ ] Test a real OTP SMS on an Indian mobile number (and confirm Email OTP + Google Sign-In still work as fallbacks).

---

## 6. Load Testing, QA & Pre-Mentor Verification

- [ ] **Run local/staging full stack test** (optional before Cloud Run):
  - `docker compose -f backend/docker-compose.production.yml up --build`
- [ ] **Run `k6` load test against staging / Cloud Run:**
  - `BASE_URL=https://mallmaze.in k6 run tests/load/k6-mallmaze.js`
  - Record: **p50 / p95 / p99 latency**, error rate (**target `< 0.1%`**), and container auto-scaling behavior.
- [ ] **Last-unit concurrency smoke test:**
  - Have 2 phones try to reserve/buy the **last 1 unit** of a test product at the same time → verify exactly **1 succeeds**, **1 gets `409 Out of stock`**, online stock drops to `0`, and order appears in **My Orders** + **Store Dashboard**.
- [ ] **Full real end-to-end smoke test:**
  - Sign in (Google + SMS/Email OTP) → register 1 test store → upload logo/banner/product (confirm R2 WebP URL) → open `/store/<slug>` → scan QR code with phone camera → place 1 small real Razorpay order → confirm webhook, Shiprocket status, SSE live tracking, and Store Dashboard update.
- [ ] **Hand staging URL to Bugmagnets** (1 month free QA from T-Hub Outpost) and fix any reported issues.
- [ ] **Prepare T-Hub Mentor Demo Pack:**
  - Live URL (`mallmaze.in`)
  - Architecture diagram (`Cloudflare CDN/WAF/R2` → `GCP Cloud Run Hyderabad` → `Cloud SQL PostGIS` + `Redis` + `MSG91` + `Razorpay Route` + `Shiprocket`)
  - `k6` load test screenshots + `GET /api/metrics` (`p95`, circuit breakers, cache hits)
  - Zero-oversell test proof + cost-per-10k-users estimate (from Cloud Admiral).

---

## 7. Security & Store Onboarding Reminders

- [ ] Never commit `.env`, API keys, R2 secret keys, or screenshots (`ui-check-*.png`, `.cursor/`, `demo-video/`) to GitHub.
- [ ] Keep **Razorpay Route** bank KYC & verification active for every real merchant before enabling online payouts.
- [ ] Check all store product images in Supabase/AutoShelf have valid URLs (note: Raj Electronics' broken Unsplash URL is already mapped to `/assets/media/products/samsung-qled-tv.webp` by the backend, and you can replace it with a real store photo anytime in AutoShelf).
- [ ] Enable **branch protection** on `main` (require GitHub Actions CI `MallMaze CI` to pass before merging).

---

## 8. Remaining Items From the 28-Point Production Audit

All code-level changes are already committed and pushed on `origin/main` (`1566f38` and earlier). These are the exact items that still require **external accounts, cloud approval, or production migration** to become 100% active:

- [ ] **#5 Fix N+1 / `app_state` JSONB blob** — Batched `Promise.all`, zero `TRUNCATE` locks (`ON CONFLICT DO UPDATE` upserts), and normalized [schema-production.sql](backend/src/db/schema-production.sql) are pushed; **pending:** apply schema on Cloud SQL and migrate live routes in `backend/server.js` to direct SQL queries (`orders-repo.js` / `inventory.js`).
- [ ] **#16 Horizontal scaling** — `backend/Dockerfile` and `scripts/deploy-gcp-cloud-run.sh` (`1 → 20` containers) are pushed; **pending:** deploy to Google Cloud Run (`asia-south2` Hyderabad) after T-Hub approval.
- [ ] **#18 Keep server stateless (shared cache/sessions)** — R2 uploads are live and `backend/src/cache/redis.js` is pushed; **pending:** add `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (or Memorystore Redis) so state shares across multiple containers.
- [ ] **#19 API load balancing** — Cloudflare Pages edge load-balances frontend globally; **pending:** Cloud Run load-balances API traffic once deployed.
- [ ] **#22 Automated backups** — `scripts/backup-postgres.sh` is pushed; **pending:** enable Cloud SQL automated daily backups + PITR (or schedule `backup-postgres.sh` on cron/Cloud Scheduler).
- [ ] **#27 Automated rollbacks** — `scripts/rollback-cloud-run.sh` is pushed; **pending:** connect to live Cloud Run service revisions once deployed.
- [ ] **Full external error alerting (part of #23/#24/#28)** — Structured JSON logs, `X-Request-Id`, W3C `traceparent`, `p50/p95/p99` in `GET /api/metrics`, and `backend/src/observability/sentry.js` are pushed; **pending:** add `SENTRY_DSN` and uptime monitors on `/api/health` & `/api/ready`.

