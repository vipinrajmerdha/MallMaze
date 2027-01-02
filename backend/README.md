# MallMaze API

Node API for the deployable MVP:

- OTP login by email or phone
- Catalog API for frontend data hydration
- Razorpay order creation with **Route transfers** to store linked accounts
- Automated store payouts on paid orders (`store_payouts` ledger)
- Store registration collects bank details and provisions Razorpay linked accounts
- Business store applications collect legal details, verified representative contacts, Maps location references, and optional encrypted documents
- Order storage with platform fee, delivery fee, and tax breakdown
- Direct order detail and notification APIs for customer pages
- Delivery job abstraction for manual ops or partner integrations
- Local Stores product/store persistence endpoints
- Scan & Go receipt creation and exit verification APIs
- Support ticket creation and history
- Razorpay webhook handling for paid orders
- PostgreSQL production persistence through `DATABASE_URL`, with queryable `mm_*` tables for users, stores, products, stock, orders, receipts, delivery, and support data

## Run

```bash
npm install
copy backend\.env.example backend\.env
npm start
```

The API runs on `http://localhost:4000` by default.

Without `DATABASE_URL`, the API stores development data in `backend/data/app-db.json`.
With `DATABASE_URL`, the same routes store the canonical state in PostgreSQL `app_state`
and maintain query-friendly reporting tables such as `mm_users`, `mm_products`,
`mm_stock_events`, `mm_orders`, and `mm_scan_receipts`.

## Active Routes

- `POST /api/auth/otp/request`, `POST /api/auth/otp/verify`
- `POST /api/business/places/autocomplete`, `POST /api/business/places/details`
- `POST /api/business/gst/verify`, `POST /api/store-applications`, `POST /api/stores/access-requests`
- `GET /api/admin/stores`, `POST /api/admin/stores/verify`, `/reject`, `/request-info`, `/suspend`, `GET /api/admin/stores/document`
- `GET /api/catalog`
- `POST /api/stores/register`, `POST /api/stores/bank-details`, `GET /api/store/payouts`
- `POST /api/payments/razorpay/order`, `POST /api/payments/razorpay/verify`, `POST /api/payments/razorpay/webhook`
- `GET /api/orders`, `GET /api/orders/detail?id=ORD-...`
- `GET /api/notifications`
- `POST /api/scan/receipts`, `GET /api/scan/receipts?token=MM-...`, `POST /api/scan/receipts/verify`
- `GET /api/support/tickets`, `POST /api/support/tickets`
- `GET /api/autoshelf/stores`, `POST /api/autoshelf/stores`, `DELETE /api/autoshelf/stores?id=...`
- `POST /api/autoshelf/products`, `DELETE /api/autoshelf/products?id=...`

## Production Notes

- Set `OTP_DEV_MODE=false` and wire an SMS/email provider in `POST /api/auth/otp/request`.
- Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Enable **Razorpay Route** on your business account.
- Store owners must submit bank details at registration; linked accounts are created automatically.
- Create a PostgreSQL database and set `DATABASE_URL`. Run `psql "$DATABASE_URL" -f backend/schema.sql` once before real traffic.
- Apply `backend/migrations/004_business_verification_indexes.sql` after the base schema. Store data stays in existing `app_state`/`mm_stores.raw_data`; the migration adds searchable duplicate-review indexes and does not make GSTIN globally unique.
- Set `GOOGLE_PLACES_API_KEY` to a server-side key restricted to Places API (New). Without it, applicants can enter their address manually.
- Configure an authorised GST provider adapter using `GST_VERIFICATION_URL` and `GST_VERIFICATION_TOKEN`. The adapter accepts `POST {"gstin":"..."}` and should return `registration_status` (active/cancelled/suspended/unavailable), `legal_name`, `trade_name`, and `principal_place_of_business` or `address`. Without credentials, GST submissions are explicitly queued for manual review.
- Set `BUSINESS_DOC_ENCRYPTION_KEY` to a unique 32+ character secret before accepting private documents. Documents are AES-256-GCM encrypted in app state and downloadable only through the admin-authenticated document endpoint. Losing this key makes existing documents unreadable.
- Existing contact binding uses OTP and Account Settings. Store applications require the representative email to be verified on the authenticated MallMaze account. A representative mobile number and its verification are optional.
- Configure webhooks for `payment.captured`, `order.paid`, `transfer.processed`, and `transfer.failed` → `/api/payments/razorpay/webhook`.
- Delivery partners should be implemented behind the `deliveryPlanForOrder` boundary so the order lifecycle stays stable while providers change.
