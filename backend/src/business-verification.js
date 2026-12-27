"use strict";

function normalizeBusinessName(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeAddress(value) {
  return String(value || "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function isValidGstin(value) {
  const gstin = String(value || "").trim().toUpperCase();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return false;
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let factor = 2;
  let sum = 0;
  for (let i = 13; i >= 0; i -= 1) {
    const code = alphabet.indexOf(gstin[i]);
    if (code < 0) return false;
    const product = code * factor;
    sum += Math.floor(product / 36) + (product % 36);
    factor = factor === 2 ? 1 : 2;
  }
  const check = (36 - (sum % 36)) % 36;
  return alphabet[check] === gstin[14];
}

function findStoreDuplicates(stores, candidate) {
  const gstin = String(candidate.gstin || "").trim().toUpperCase();
  const placeId = String(candidate.google_place_id || "").trim();
  const phone = String(candidate.business_phone || candidate.phone || "").replace(/\D/g, "");
  const name = normalizeBusinessName(candidate.legal_business_name || candidate.name);
  const address = normalizeAddress(candidate.address || candidate.formatted_address);
  return (stores || []).filter((store) => {
    const sameGstin = gstin && String(store.gstin || "").toUpperCase() === gstin;
    const samePlace = placeId && String(store.google_place_id || "") === placeId;
    const storedPhone = String(store.business_phone || store.phone || "").replace(/\D/g, "");
    const samePhone = phone && storedPhone === phone;
    const sameNameAddress = name && address
      && normalizeBusinessName(store.legal_business_name || store.name) === name
      && normalizeAddress(store.address || store.address_line) === address;
    return Boolean(sameGstin || samePlace || samePhone || sameNameAddress);
  }).map((store) => ({
    id: String(store.id || ""),
    name: String(store.name || "Business under review"),
    status: String(store.application_status || store.verification_status || "pending")
  }));
}

module.exports = { normalizeBusinessName, normalizeAddress, isValidGstin, findStoreDuplicates };
