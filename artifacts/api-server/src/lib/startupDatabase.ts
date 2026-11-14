export const STARTUP_DATABASE_RECOVERY_TIMEOUT_MS = 10_000;

export async function withStartupDatabaseDeadline<T>(
  operation: () => Promise<T>,
  timeoutMs = STARTUP_DATABASE_RECOVERY_TIMEOUT_MS,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error("Startup database recovery deadline exceeded");
      Object.assign(error, { code: "QUERY_TIMEOUT" });
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve().then(operation), deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
