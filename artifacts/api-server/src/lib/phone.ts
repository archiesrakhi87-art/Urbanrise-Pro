/** Normalize a supported Indian mobile number to its 10-digit national form. */
export function normalizeIndianPhone(value: string): string | null {
  const compact = value.trim().replace(/[\s()-]/g, "");
  const match = /^(?:\+91|0091|91)?([6-9]\d{9})$/.exec(compact);
  return match?.[1] ?? null;
}