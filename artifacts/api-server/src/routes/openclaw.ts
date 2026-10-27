import { Router, type IRouter } from "express";
import { GetOpenClawHealthResponse } from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { checkOpenClawHealth } from "../lib/openclawProvider";

const router: IRouter = Router();
router.use(privateAccess);

router.get("/openclaw/health", async (req, res) => {
  const state = await checkOpenClawHealth();
  const requestLogger = (req as unknown as {
    log?: { info: (fields: Record<string, string | null>, message: string) => void };
  }).log;
  requestLogger?.info({
    provider: "openclaw",
    status: state.status,
    errorCode: state.errorCode,
  }, "OpenClaw health check completed");
  res.json(GetOpenClawHealthResponse.parse(state));
});

export default router;
