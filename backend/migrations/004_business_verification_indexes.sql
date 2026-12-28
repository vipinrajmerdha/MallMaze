-- Business registration metadata remains in the existing app_state and mm_stores.raw_data records.
-- These indexes support duplicate review without making GSTIN globally unique, since one GST registration may have branches.
BEGIN;

CREATE TABLE IF NOT EXISTS mm_stores (
  id text PRIMARY KEY,
  name text NOT NULL,
  category text,
  owner_name text,
  phone text,
  address text,
  verification_status text,
  created_at timestamptz,
  updated_at timestamptz,
  raw_data jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS mm_stores_gstin_lookup_idx
  ON mm_stores ((upper(coalesce(raw_data->>'gstin', ''))))
  WHERE coalesce(raw_data->>'gstin', '') <> '';

CREATE INDEX IF NOT EXISTS mm_stores_google_place_id_lookup_idx
  ON mm_stores ((raw_data->>'google_place_id'))
  WHERE coalesce(raw_data->>'google_place_id', '') <> '';

CREATE INDEX IF NOT EXISTS mm_stores_business_phone_lookup_idx
  ON mm_stores ((regexp_replace(coalesce(raw_data->>'business_phone', raw_data->>'phone', ''), '[^0-9]', '', 'g')))
  WHERE coalesce(raw_data->>'business_phone', raw_data->>'phone', '') <> '';

CREATE INDEX IF NOT EXISTS mm_stores_business_name_address_lookup_idx
  ON mm_stores (
    (regexp_replace(lower(coalesce(raw_data->>'legal_business_name', raw_data->>'name', '')), '[^a-z0-9]+', '', 'g')),
    (regexp_replace(lower(coalesce(raw_data->>'address', raw_data->>'address_line', '')), '[^a-z0-9]+', '', 'g'))
  )
  WHERE coalesce(raw_data->>'legal_business_name', raw_data->>'name', '') <> '';

CREATE INDEX IF NOT EXISTS mm_stores_application_status_lookup_idx
  ON mm_stores ((raw_data->>'application_status'))
  WHERE coalesce(raw_data->>'application_status', '') <> '';

COMMIT;
