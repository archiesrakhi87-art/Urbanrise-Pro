import test from "node:test";
import assert from "node:assert/strict";
import { normalizeIndianPhone } from "./phone";

test("normalizes supported Indian mobile formats", () => {
  assert.equal(normalizeIndianPhone("9876543210"), "9876543210");
  assert.equal(normalizeIndianPhone("+91 98765 43210"), "9876543210");
  assert.equal(normalizeIndianPhone("0091-98765-43210"), "9876543210");
  assert.equal(normalizeIndianPhone("919876543210"), "9876543210");
});

test("rejects invalid and non-mobile Indian numbers", () => {
  assert.equal(normalizeIndianPhone("12345"), null);
  assert.equal(normalizeIndianPhone("5123456789"), null);
  assert.equal(normalizeIndianPhone("+1 9876543210"), null);
  assert.equal(normalizeIndianPhone("98765432100"), null);
});