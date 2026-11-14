import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";
import { safeDatabaseErrorCode } from "../lib/databaseError";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/readyz", async (req, res) => {
  try {
    await pool.query("SELECT 1");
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
