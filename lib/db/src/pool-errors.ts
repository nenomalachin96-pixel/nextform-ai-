import { EventEmitter } from "node:events";

type PoolErrorLog = {
  event: "postgres_idle_client_error" | "postgres_active_client_error";
  code: string;
};

type ClientErrorEmitter = Pick<EventEmitter, "on" | "off">;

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
 * event only while the pool client is acquired; the query still rejects and
 * the pool removes the broken client on release. pg has a distinct pool error
 * event for idle clients. Log only SQLSTATE, never raw connection details.
 */
export function installPoolErrorHandler(
  pool: Pick<EventEmitter, "on">,
  writeLog: (entry: PoolErrorLog) => void = (entry) => {
    console.error(JSON.stringify(entry));
  },
): void {
  pool.on("error", (error: unknown) => {
    writeLog({ event: "postgres_idle_client_error", code: safeErrorCode(error) });
  });

  const activeListeners = new WeakMap<object, (error: unknown) => void>();
  pool.on("acquire", (client: unknown) => {
    if (!(client instanceof EventEmitter)) return;
    const onError = (error: unknown) => {
      writeLog({ event: "postgres_active_client_error", code: safeErrorCode(error) });
    };
    activeListeners.set(client, onError);
    client.on("error", onError);
  });
  pool.on("release", (_error: unknown, client: unknown) => {
    if (!(client instanceof EventEmitter)) return;
    const onError = activeListeners.get(client);
    if (!onError) return;
    client.off("error", onError);
    activeListeners.delete(client);
  });
}
