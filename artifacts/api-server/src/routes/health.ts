import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { safeDatabaseErrorCode } from "../lib/databaseError";

const router: IRouter = Router();
const READINESS_QUERY_TIMEOUT_MS = 2_000;
type ReadinessClient = {
  query(sql: string): Promise<unknown>;
  release(error?: Error): void;
};

async function checkDatabaseReadiness(): Promise<void> {
  let client: ReadinessClient | undefined;
  let timeoutError: Error | undefined;
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timeoutError = Object.assign(
        new Error("Database readiness query deadline exceeded"),
        { code: "ETIMEDOUT" },
      );
      reject(timeoutError);
    }, READINESS_QUERY_TIMEOUT_MS);
  });
  const connection = pool.connect() as Promise<ReadinessClient>;

  try {
    client = await Promise.race([connection, deadline]);
    await Promise.race([client.query("SELECT 1"), deadline]);
  } catch (error) {
    const releaseError = timeoutError ?? undefined;
    if (client) {
      client.release(releaseError);
    } else if (timeoutError) {
      // If pool acquisition itself crosses the deadline, release a client
      // that arrives later instead of leaving it checked out.
      void connection.then((lateClient) => lateClient.release(timeoutError), () => {});
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }

  client.release();
}

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (req, res) => {
  try {
    await checkDatabaseReadiness();
    res.json({ status: "ok" });
  } catch (error) {
    req.log.warn(
      { event: "database_readiness_failed", code: safeDatabaseErrorCode(error) },
      "Database readiness check failed",
    );
    res.status(503).json({ status: "not_ready", error: "DATABASE_UNAVAILABLE" });
  }
});

export default router;
