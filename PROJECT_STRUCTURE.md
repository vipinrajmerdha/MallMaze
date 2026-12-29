# MallMaze — Project Structure Guide

Everything in this repository is organized into **4 clear parts**. Nothing is hidden — live URLs stay at the root so **Cloudflare Pages**, **Render**, and **`service-worker.js`** stay fast and unbroken.

```text
MallMaze/
├── *.html                    # Live frontend pages (grouped below)
├── assets/                   # Shared frontend code & media
│   ├── css/                  # Stylesheets (storefront-branded.css, store-register.css, etc.)
│   ├── js/                   # Browser scripts (api-client.js, main.js, store-page.js, qr.js, etc.)
│   └── media/                # Static images, hero video, store banners, product WebPs
│       ├── store-banners/    # Bespoke desktop (2400x1000) & phone (1080x1350) banners
│       └── products/         # Committed product WebP fallbacks
├── functions/                # Cloudflare Pages Edge Functions (same-origin proxy & routes)
│   ├── api/[[path]].js       # Proxies /api/* -> API_ORIGIN (Render today, Cloud Run later)
│   ├── store/[[slug]].js     # Serves store.html at /store/<slug> (HTTP 200)
│   ├── scan/store/[[id]].js  # Serves scan.html at /scan/store/<id> (HTTP 200)
│   ├── uploads/[[path]].js   # Edge-caches legacy /uploads/*
│   └── assets/media/         # Proxies >25MB hero video until moved to R2
├── backend/                  # Node.js 20 API Server (Render / GCP Cloud Run)
│   ├── server.js             # Main HTTP server, 111 API routes, auth, Razorpay, Shiprocket
│   ├── uploads.js            # sharp WebP compression + Cloudflare R2 uploader
│   ├── marketplace.js        # Typo-tolerant smart search & store analytics
│   ├── payments.js           # Order payment confirmation
│   ├── razorpay-route.js     # Multi-store split payouts & bank KYC
│   ├── shiprocket.js         # Courier shipment creation, labels & tracking
│   ├── image-service.js      # Image validation & EXIF stripping
│   ├── src/                  # Clean modular production infrastructure
│   │   ├── cache/            # redis.js (Upstash Redis + LRU) & rate-limit.js
│   │   ├── db/               # pool.js, inventory.js, orders-repo.js, idempotency.js,
│   │   │                     #   schema-production.sql, unify-supabase.js
│   │   ├── jobs/             # queue.js (retry background jobs)
│   │   ├── messaging/        # msg91.js (Indian DLT SMS OTP adapter)
│   │   ├── observability/    # logger.js, sentry.js, tracing.js (W3C traceparent + p95)
│   │   ├── realtime/         # events.js (SSE + cross-instance Redis fanout)
│   │   ├── resilience/       # circuit-breaker.js (CLOSED/OPEN/HALF_OPEN)
│   │   └── storage/          # r2.js (Cloudflare R2 AWS SigV4 uploader)
│   ├── __tests__/            # 12 Jest unit & integration test suites
│   ├── Dockerfile            # Production non-root Node 20 container
│   └── docker-compose.production.yml  # Local PostGIS + Redis + API mirror stack
├── scripts/                  # Build, deploy, backup & rollback scripts
│   ├── build-cf-pages.js     # Packs clean frontend into dist-pages/ (no backend files)
│   ├── build-check.js        # Validates all 44 HTML pages & required assets
│   ├── deploy-gcp-cloud-run.sh  # 1-command deploy to GCP Hyderabad (asia-south2)
│   ├── rollback-cloud-run.sh # 1-command rollback to previous Cloud Run revision
│   └── backup-postgres.sh    # Daily gzipped pg_dump with 14-day retention
├── tests/load/               # k6 load test suite (k6-mallmaze.js)
├── .github/workflows/ci.yml  # GitHub Actions CI (build check, ESLint, Jest)
├── _redirects / _headers     # Cloudflare Pages routing & cache/security headers
├── needtodo.md               # Post-approval T-Hub / GCP / MSG91 launch checklist
└── PROJECT_STRUCTURE.md      # This file
```

---

## Live HTML Pages by Role

| Role | Pages |
|---|---|
| **Public / Shopper** | `index.html` (public landing page), `shop.html` (marketplace homepage), `products.html`, `product.html`, `compare.html`, `deals.html`, `malls.html`, `mall.html`, `cart.html`, `wishlist.html`, `checkout-success.html`, `orders.html`, `order.html`, `reservations.html`, `scan.html`, `scan-receipt.html`, `verify-receipt.html`, `queue.html`, `notifications.html`, `support.html`, `feedback.html`, `signin.html` (standalone sign-in), `login.html` (compatibility redirect), `dashboard.html`, `offline.html` |
| **Branded Store Page** | `store.html` (served at `/store/<slug>` via Cloudflare Pages Function) |
| **Merchant / Store Owner & POS** | `autoshelf.html` (`?view=create` 4-step wizard), `register-store.html`, `store-dashboard.html`, `pos.html`, `pos-orders.html`, `inventory.html`, `customers.html`, `payments.html`, `expenses.html`, `reports.html`, `profit-loss.html`, `statistic.html`, `statistics.html`, `merchant-pitch.html`, `walkthrough.html` |
| **Admin Console** | `admin-dashboard.html`, `admin-stores.html`, `admin-delivery-partners.html`, `data-viewer.html` |
| **Utilities** | `sw-reset.html` |

---

## Where Data Lives (Production)

- **Supabase PostgreSQL (`Mumbai ap-south-1`):** Single permanent database for users, sessions, stores, products, orders, reservations, stock ledger, idempotency keys, and audit logs.
- **Upstash Redis (`mallmaze-cache`, Mumbai):** Hot catalog/store cache, distributed rate limiting, idempotency cache, and cross-instance SSE fanout.
- **Cloudflare R2 (`mallmaze-media`, APAC):** Permanent WebP store banners, logos, and product photos (₹0 egress forever).
- **Cloudflare Pages (`mallmaze.pages.dev`):** Global CDN serving the frontend & same-origin edge proxy.
