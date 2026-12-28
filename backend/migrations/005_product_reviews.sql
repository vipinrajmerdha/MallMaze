-- Verified shopper reviews: one published review per product and buyer.
create table if not exists mm_product_reviews (
  id text primary key,
  product_id text not null,
  user_id text not null,
  order_id text not null,
  rating smallint not null check (rating between 1 and 5),
  title text not null default '',
  body text not null,
  status text not null default 'published',
  created_at timestamptz,
  updated_at timestamptz,
  raw_data jsonb not null,
  unique (product_id, user_id)
);

create index if not exists idx_mm_product_reviews_product
  on mm_product_reviews(product_id, status, created_at desc);
create index if not exists idx_mm_product_reviews_user
  on mm_product_reviews(user_id, updated_at desc);
