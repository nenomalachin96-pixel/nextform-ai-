import { EventEmitter } from "node:events";

type PoolErrorLog = {
  event: "postgres_idle_client_error" | "postgres_active_client_error";
  code: string;
};

type ClientErrorEmitter = {
  on(event: "error", listener: (error: unknown) => void): unknown;
};

function isClientErrorEmitter(client: unknown): client is ClientErrorEmitter {
  return Boolean(
    client &&
    typeof client === "object" &&
    "on" in client &&
    typeof (client as { on?: unknown }).on === "function",
  );
}

function safeErrorCode(error: unknown): string {
  const candidate = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : undefined;
  return typeof candidate === "string" && /^[0-9A-Z]{5}$/.test(candidate)
    ? candidate
    : "PG_POOL_ERROR";
}

/**
 * pg emits an error on an acquired Client when its socket dies, separately
 * from rejecting that Client's active query. Without a listener, EventEmitter
 * treats that as uncaught and can terminate the API process. Consume this
 * event from every connected client, logging it only while acquired. Keeping a
 * no-op listener after release also covers a socket error racing with release;
 * pg's own pool listener still reports idle-client errors. Query rejection is
 * unchanged. Log only SQLSTATE, never raw connection details.
 */
export function installPoolErrorHandler(
  pool: Pick<EventEmitter, "on">,
  writeLog: (entry: PoolErrorLog) => void = (entry) => {
    console.error(JSON.stringify(entry));
  },
): void {
  const activeClients = new WeakSet<object>();
  const safeWriteLog = (entry: PoolErrorLog) => {
    try {
      writeLog(entry);
    } catch {
      // Diagnostic output must not turn a database failure into process failure.
    }
  };

  pool.on("error", (error: unknown) => {
    safeWriteLog({ event: "postgres_idle_client_error", code: safeErrorCode(error) });
  });

  pool.on("connect", (client: unknown) => {
    if (!isClientErrorEmitter(client)) return;
    client.on("error", (error) => {
      if (activeClients.has(client as object)) {
        safeWriteLog({
          event: "postgres_active_client_error",
          code: safeErrorCode(error),
        });
      }
    });
  });
  pool.on("acquire", (client: unknown) => {
    if (client && typeof client === "object") activeClients.add(client);
  });
  pool.on("release", (_error: unknown, client: unknown) => {
    if (client && typeof client === "object") activeClients.delete(client);
  });
}
