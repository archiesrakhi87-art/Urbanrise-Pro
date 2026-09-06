import test from "node:test";
import assert from "node:assert/strict";
import type { Express } from "express";
import {
  buildKycObjectPath,
  isManagedKycObjectPath,
  validateKycFile,
} from "./kyc-storage";

function file(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: "file",
    originalname: "identity.pdf",
    encoding: "7bit",
    mimetype: "application/pdf",
    size: 100,
    destination: "",
    filename: "",
    path: "",
    buffer: Buffer.from("test"),
    stream: null as never,
    ...overrides,
  };
}

test("accepts matching KYC MIME types and extensions", () => {
  assert.deepEqual(validateKycFile(file()), { extension: ".pdf" });
  assert.deepEqual(
    validateKycFile(file({ originalname: "selfie.JPG", mimetype: "image/jpeg" })),
    { extension: ".jpg" },
  );
});

test("rejects mismatched, unsupported, empty, and oversized files", () => {
  assert.throws(() => validateKycFile(file({ originalname: "identity.exe" })));
  assert.throws(() => validateKycFile(file({ mimetype: "text/plain", originalname: "id.txt" })));
  assert.throws(() => validateKycFile(file({ size: 0 })));
  assert.throws(() => validateKycFile(file({ size: 10 * 1024 * 1024 + 1 })));
});

test("generates and recognizes provider-scoped private object paths", () => {
  const objectPath = buildKycObjectPath(12, 34, "id_doc", ".pdf");
  assert.match(objectPath, /^providers\/12\/34\/id_doc\/[0-9a-f-]+\.pdf$/);
  assert.equal(isManagedKycObjectPath(objectPath), true);
  assert.equal(isManagedKycObjectPath("../secret.pdf"), false);
});