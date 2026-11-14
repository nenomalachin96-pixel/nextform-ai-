const safePostgresCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
]);

export function safeDatabaseErrorCode(error: unknown): string {
  const candidate = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;

  if (typeof candidate !== "string") return "DATABASE_UNAVAILABLE";
  if (/^[0-9A-Z]{5}$/.test(candidate) || safePostgresCodes.has(candidate)) {
    return candidate;
  }
  return "DATABASE_UNAVAILABLE";
}
