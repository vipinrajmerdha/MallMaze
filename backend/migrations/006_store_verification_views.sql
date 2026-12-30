-- Store registration is persisted in app_state. These owner-only views make
-- the two review queues easy to inspect in Supabase without copying PII into
-- a second source of truth or exposing raw application records to the API.
BEGIN;

CREATE SCHEMA IF NOT EXISTS mallmaze_admin;
REVOKE ALL ON SCHEMA mallmaze_admin FROM PUBLIC;

CREATE OR REPLACE VIEW mallmaze_admin.store_directory
WITH (security_invoker = true)
AS
SELECT
  item.store->>'id' AS store_id,
  item.store->>'name' AS store_name,
  item.store->>'legal_business_name' AS legal_business_name,
  item.store->>'category' AS category,
  item.store->>'city' AS city,
  item.store->>'state' AS state,
  COALESCE(
    NULLIF(LOWER(item.store->>'verification_status'), ''),
    NULLIF(LOWER(item.store->>'status'), ''),
    'pending'
  ) AS verification_status,
  COALESCE(NULLIF(item.store->>'application_status', ''), 'pending_review') AS application_status,
  CASE
    WHEN jsonb_typeof(item.store->'is_published') = 'boolean'
    THEN (item.store->>'is_published')::boolean
    ELSE false
  END AS is_published,
  item.store->>'submitted_at' AS submitted_at,
  item.store->>'verified_at' AS verified_at,
  item.store->>'published_at' AS published_at,
  item.store->>'created_at' AS created_at,
  item.store->>'updated_at' AS updated_at
FROM public.app_state AS state
CROSS JOIN LATERAL jsonb_array_elements(
  CASE
    WHEN jsonb_typeof(state.data->'stores') = 'array' THEN state.data->'stores'
    ELSE '[]'::jsonb
  END
) AS item(store)
WHERE state.id = 'default'
  AND NULLIF(item.store->>'id', '') IS NOT NULL;

CREATE OR REPLACE VIEW mallmaze_admin.unverified_stores
WITH (security_invoker = true)
AS
SELECT *
FROM mallmaze_admin.store_directory
WHERE verification_status NOT IN ('verified', 'active', 'approved');

CREATE OR REPLACE VIEW mallmaze_admin.verified_stores
WITH (security_invoker = true)
AS
SELECT *
FROM mallmaze_admin.store_directory
WHERE verification_status IN ('verified', 'active', 'approved');

REVOKE ALL ON ALL TABLES IN SCHEMA mallmaze_admin FROM PUBLIC;
COMMIT;
