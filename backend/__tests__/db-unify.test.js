"use strict";

const { mapStoreRow, mapProductRow } = require("../src/db/unify-supabase");

describe("Unified PostgreSQL migration mappers", () => {
  test("maps store rows safely with slug and theme defaults", () => {
    const s = mapStoreRow({ id: "s1", name: "Raj Electronics", category: "Electronics", style_preset: "invalid" });
    expect(s).toMatchObject({
      id: "s1",
      name: "Raj Electronics",
      slug: "raj-electronics",
      city: "Hyderabad",
      brand_color: "#d91f26",
      style_preset: "bold",
      is_published: true
    });
  });

  test("maps product rows into non-negative paise and replaces broken Samsung TV URL", () => {
    const p = mapProductRow({
      id: "p1",
      store_id: "s1",
      name: 'Samsung 65" QLED TV',
      price_inr: 89999,
      stock_qty: 12,
      image_url: "https://images.unsplash.com/photo-1593359677879-a4bb92f4834c?w=400"
    });
    expect(p).toMatchObject({
      id: "p1",
      store_id: "s1",
      price_paise: 8999900,
      original_price_paise: 8999900,
      stock_count: 12,
      image_url: "/assets/media/products/samsung-qled-tv.webp",
      is_active: true
    });
  });
});
