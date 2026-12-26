# MallMaze

Hyperlocal omnichannel retail platform connecting local stores and malls with branded storefronts, Scan & Go, in-store reservations, price comparison, POS billing, Razorpay Route split payouts, and Shiprocket delivery.

- **Live Website (Cloudflare Pages CDN):** `https://mallmaze.pages.dev`
- **Backend API (Render → GCP Cloud Run ready):** `https://mallmaze-h0nr.onrender.com`
- **Project Structure Guide:** [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md)
- **Post-Approval Launch Checklist:** [needtodo.md](needtodo.md)

---

## Production Stack

| Layer | Service |
|---|---|
| **Frontend & CDN** | Cloudflare Pages + Edge Functions (`functions/`) |
| **Media Storage** | Cloudflare R2 (`mallmaze-media`, WebP via `sharp`) |
| **Database** | Supabase PostgreSQL (`Mumbai ap-south-1`) with PostGIS & `pg_trgm` |
| **Cache & Rate Limit** | Upstash Redis (`mallmaze-cache`, `Mumbai ap-south-1`) |
| **Backend API** | Node.js 20 (`backend/server.js` + modular `backend/src/`) |
| **Payments & Delivery** | Razorpay Route + Shiprocket |
| **Auth** | Email OTP, Google Sign-In, Username/Password, MSG91 SMS OTP adapter |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`), auto-deploy to Render & Cloudflare Pages |

---

## Quick Commands

```powershell
# Validate all 44 HTML files and required assets
node scripts/build-check.js

# Build clean Cloudflare Pages bundle (dist-pages/)
node scripts/build-cf-pages.js

# Run backend linter & tests
cd backend
npm run lint
npm test

# One-time PostgreSQL production schema migration (Supabase / Cloud SQL)
npm run db:migrate:prod
```

## Health & Monitoring Endpoints

- `GET /api/health` — basic API, PostgreSQL & Supabase connectivity check
- `GET /api/ready` — component readiness (PostgreSQL, Upstash Redis, Cloudflare R2, MSG91, job queue)
- `GET /api/metrics` — memory usage, `p50/p95/p99` latency, circuit breakers, cache hit/miss counters
- `GET /api/version` — service version & branch
