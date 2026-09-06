import type { Express } from "express";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 300;
const allowedFiles = new Map<string, readonly string[]>([
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/png", [".png"]],
  ["image/webp", [".webp"]],
  ["application/pdf", [".pdf"]],
  ["video/mp4", [".mp4"]],
]);

export class KycStorageError extends Error {}

type KycStorageConfig = {
  url: string;
  serviceRoleKey: string;
  bucket: string;
};

function getConfig(): KycStorageConfig | null {
  const url = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  const bucket = process.env["SUPABASE_KYC_BUCKET"];
  if (!url || !serviceRoleKey || !bucket || process.env["KYC_UPLOADS_ENABLED"] !== "true") {
    return null;
  }
  return { url, serviceRoleKey, bucket };
}

function requireConfig(): KycStorageConfig {
  const config = getConfig();
  if (!config) {
    throw new KycStorageError("KYC uploads are not configured");
  }
  return config;
}

function storageHeaders(config: KycStorageConfig): Record<string, string> {
  return {
    apikey: config.serviceRoleKey,
    Authorization: `Bearer ${config.serviceRoleKey}`,
  };
}

function getExtension(filename: string): string {
  const match = /\.([a-zA-Z0-9]+)$/.exec(filename);
  return match ? `.${match[1].toLowerCase()}` : "";
}

export function validateKycFile(file: Express.Multer.File): { extension: string } {
  if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
    throw new KycStorageError("KYC file must be between 1 byte and 10 MB");
  }
  const extensions = allowedFiles.get(file.mimetype);
  const extension = getExtension(file.originalname);
  if (!extensions || !extensions.includes(extension)) {
    throw new KycStorageError("Unsupported KYC file type");
  }
  return { extension };
}

export function isKycStorageConfigured(): boolean {
  return getConfig() !== null;
}

export function buildKycObjectPath(
  userId: number,
  providerId: number,
  documentKind: "photo" | "id_doc",
  extension: string,
): string {
  // IDs are server-derived and the extension is validated before this is called.
  return `providers/${userId}/${providerId}/${documentKind}/${crypto.randomUUID()}${extension}`;
}

export function isManagedKycObjectPath(value: string | null): value is string {
  return Boolean(value && /^providers\/\d+\/\d+\/(?:photo|id_doc)\/[0-9a-f-]+\.(?:jpg|jpeg|png|webp|pdf|mp4)$/i.test(value));
}

export async function uploadKycObject(
  objectPath: string,
  file: Express.Multer.File,
): Promise<void> {
  const config = requireConfig();
  const response = await fetch(
    `${config.url}/storage/v1/object/${encodeURIComponent(config.bucket)}/${objectPath.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "POST",
      headers: {
        ...storageHeaders(config),
        "Content-Type": file.mimetype,
        "x-upsert": "false",
      },
      body: file.buffer,
    },
  );
  if (!response.ok) {
    throw new KycStorageError("Unable to store KYC document");
  }
}

export async function createKycSignedUrl(objectPath: string): Promise<string> {
  const config = requireConfig();
  const response = await fetch(
    `${config.url}/storage/v1/object/sign/${encodeURIComponent(config.bucket)}/${objectPath.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "POST",
      headers: { ...storageHeaders(config), "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: SIGNED_URL_TTL_SECONDS }),
    },
  );
  if (!response.ok) {
    throw new KycStorageError("Unable to access KYC document");
  }
  const payload = (await response.json()) as { signedURL?: unknown };
  if (typeof payload.signedURL !== "string" || !payload.signedURL) {
    throw new KycStorageError("Storage returned an invalid signed URL");
  }
  return payload.signedURL.startsWith("http") ? payload.signedURL : `${config.url}/storage/v1${payload.signedURL}`;
}

export async function deleteKycObject(objectPath: string | null): Promise<void> {
  if (!isManagedKycObjectPath(objectPath) || !isKycStorageConfigured()) return;
  const config = requireConfig();
  const response = await fetch(`${config.url}/storage/v1/object/${encodeURIComponent(config.bucket)}`, {
    method: "DELETE",
    headers: { ...storageHeaders(config), "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: [objectPath] }),
  });
  if (!response.ok) {
    throw new KycStorageError("Unable to remove replaced KYC document");
  }
}