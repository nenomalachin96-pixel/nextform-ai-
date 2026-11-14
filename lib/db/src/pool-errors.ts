import type { EventEmitter } from "node:events";

type PoolErrorLog = {
  event: "postgres_idle_client_error";
  code: string;
};

/**
 * pg removes failed idle clients itself. Consume its pool error event so a
 * database restart does not also terminate the HTTP server. Query rejections
 * are unchanged; never log connection details or the raw error.
 */
export function installPoolErrorHandler(
  pool: Pick<EventEmitter, "on">,
  writeLog: (entry: PoolErrorLog) => void = (entry) => {
    console.error(JSON.stringify(entry));
  },
): void {
  pool.on("error", (error: unknown) => {
    const candidate = error && typeof error === "object" && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
    const code = typeof candidate === "string" && /^[0-9A-Z]{5}$/.test(candidate)
      ? candidate
      : "PG_POOL_ERROR";
    writeLog({ event: "postgres_idle_client_error", code });
  });
}
