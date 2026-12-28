const { isValidGstin, findStoreDuplicates } = require("../src/business-verification");
const { encryptDocument, decryptDocument } = require("../src/document-vault");

describe("business registration verification helpers", () => {
  test("accepts a GSTIN with a valid checksum and rejects malformed or changed values", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("27AAPFU0939F1Z0")).toBe(false);
    expect(isValidGstin("27AAPFU0939F1Z")).toBe(false);
  });

  test("finds exact place and normalized name/address matches while allowing different branches", () => {
    const stores = [
      { id: "a", name: "Northside Books", address: "14 Main Road, Hyderabad", google_place_id: "place-a", gstin: "27AAPFU0939F1ZV" },
      { id: "b", name: "Northside Books", address: "14 Main Road, Hyderabad", google_place_id: "place-b", gstin: "27AAPFU0939F1ZV" }
    ];
    expect(findStoreDuplicates(stores, { name: "NORTHSIDE books", address: "14 Main Road Hyderabad", google_place_id: "place-c", gstin: "27AAPFU0939F1ZV" })).toHaveLength(2);
    expect(findStoreDuplicates(stores, { name: "Northside Books", address: "8 Other Road", google_place_id: "place-c", gstin: "27AAPFU0939F1ZV" })).toHaveLength(2);
    expect(findStoreDuplicates(stores, { name: "Other shop", address: "8 Other Road", google_place_id: "place-c", gstin: "" })).toHaveLength(0);
  });

  test("encrypts private documents and rejects invalid type, size, or tampering", () => {
    const key = "test-only-business-document-key-32-characters";
    const input = { dataUrl: `data:application/pdf;base64,${Buffer.from("private proof").toString("base64")}`, name: "proof.pdf", encryptionSecret: key };
    const saved = encryptDocument(input);
    expect(saved.ciphertext).not.toContain("private proof");
    expect(decryptDocument(saved, key).toString()).toBe("private proof");
    expect(() => encryptDocument({ ...input, dataUrl: "data:text/plain;base64,aGk=" })).toThrow(/Only PDF/);
    expect(() => decryptDocument({ ...saved, tag: Buffer.alloc(16).toString("base64") }, key)).toThrow();
  });
});
