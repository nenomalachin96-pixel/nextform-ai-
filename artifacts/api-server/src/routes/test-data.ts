import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod/v4";
import { privateAccess, realUserId } from "../middlewares/privateAccess";
import {
  activateTestSession,
  cleanupTestSession,
  createTestSession,
  deleteAllTestSessions,
  listTestSessions,
} from "../lib/testData";

const router: IRouter = Router();
const manageBody = z.object({ scope: z.literal("test") });
const deleteBody = z.object({ scope: z.literal("test"), confirm: z.literal(true) });
const pathId = z.string().uuid();
const cleanupHeader = "test:cleanup";
const manageHeader = "test:manage";

function requireScope(req: Request, res: Response, expected: string) {
  if (req.get("x-nextform-test-scope") !== expected) {
    res.status(403).json({ error: "TEST_SCOPE_REQUIRED" });
    return false;
  }
  return true;
}

function totals(counts: Record<string, number>) {
  const nonContentTables = new Set(["nextform_settings", "nextform_usage", "test_files"]);
  return Object.entries(counts).reduce(
    (sum, [key, count]) => sum + (nonContentTables.has(key) ? 0 : count),
    0,
  );
}

router.get("/test-data/sessions", privateAccess, async (req, res) => {
  res.json(await listTestSessions(realUserId(req)));
});

router.post("/test-data/sessions", privateAccess, async (req, res) => {
  if (!requireScope(req, res, manageHeader)) return;
  if (!manageBody.safeParse(req.body).success) {
    res.status(400).json({ error: "TEST_SCOPE_REQUIRED" });
    return;
  }
  try {
    const result = await createTestSession(realUserId(req));
    res.status(201).json({
      session: {
        id: result.session.id,
        createdAt: result.session.createdAt.toISOString(),
        expiresAt: result.session.expiresAt.toISOString(),
        cleanedAt: null,
        status: result.session.status,
        sessionType: "manual",
        cleanupAttempts: 0,
        cleanupErrorCode: null,
        userEmail: (req as typeof req & { authUserEmail?: string }).authUserEmail ?? "",
        recordCounts: {},
        recordCount: 0,
        generatedRecordCount: 0,
      },
      scopeToken: result.scopeToken,
    });
  } catch (error) {
    const code = error instanceof Error && error.message === "TEST_SESSION_LIMIT"
      ? "TEST_SESSION_LIMIT"
      : "TEST_SESSION_CREATE_FAILED";
    res.status(code === "TEST_SESSION_LIMIT" ? 429 : 500).json({ error: code });
  }
});

router.post("/test-data/sessions/:sessionId/activate", privateAccess, async (req, res) => {
  if (!requireScope(req, res, manageHeader)) return;
  if (!manageBody.safeParse(req.body).success || !pathId.safeParse(req.params.sessionId).success) {
    res.status(400).json({ error: "TEST_SESSION_INVALID" });
    return;
  }
  const sessionId = pathId.parse(req.params.sessionId);
  const result = await activateTestSession(realUserId(req), sessionId);
  if (!result) {
    res.status(404).json({ error: "TEST_SESSION_NOT_FOUND_OR_CLOSED" });
    return;
  }
  res.json({
    session: {
      id: result.session.id,
      createdAt: result.session.createdAt.toISOString(),
      expiresAt: result.session.expiresAt.toISOString(),
      cleanedAt: null,
      status: result.session.status,
      sessionType: "manual",
      cleanupAttempts: result.session.cleanupAttempts,
      cleanupErrorCode: null,
      userEmail: (req as typeof req & { authUserEmail?: string }).authUserEmail ?? "",
      recordCounts: {},
      recordCount: 0,
      generatedRecordCount: 0,
    },
    scopeToken: result.scopeToken,
  });
});

router.delete("/test-data/sessions/:sessionId", privateAccess, async (req, res) => {
  if (!requireScope(req, res, cleanupHeader)) return;
  if (!deleteBody.safeParse(req.body).success || !pathId.safeParse(req.params.sessionId).success) {
    res.status(400).json({ error: "TEST_CLEANUP_CONFIRMATION_REQUIRED" });
    return;
  }
  const sessionId = pathId.parse(req.params.sessionId);
  const result = await cleanupTestSession({
    ownerUserId: realUserId(req),
    sessionId,
    action: "delete",
  });
  if (!result.found) {
    res.status(404).json({ error: "TEST_SESSION_NOT_FOUND" });
    return;
  }
  const response = {
    sessionId,
    status: result.status,
    deletedCounts: result.deletedCounts,
    remainingCounts: result.remainingCounts,
    deletedTotal: totals(result.deletedCounts ?? {}),
    remainingTotal: totals(result.remainingCounts ?? {}),
    errorCode: result.errorCode ?? (result.status === "cleaning" ? "TEST_CLEANUP_IN_PROGRESS" : null),
  };
  if (result.status === "cleaning") {
    res.status(409).json(response);
    return;
  }
  res.json(response);
});

router.delete("/test-data/sessions", privateAccess, async (req, res) => {
  if (!requireScope(req, res, cleanupHeader)) return;
  if (!deleteBody.safeParse(req.body).success) {
    res.status(400).json({ error: "TEST_CLEANUP_CONFIRMATION_REQUIRED" });
    return;
  }
  const results = await deleteAllTestSessions(realUserId(req));
  res.json({
    sessions: results,
    deletedTotal: results.reduce((sum, item) => sum + totals(item.deletedCounts ?? {}), 0),
    remainingTotal: results.reduce((sum, item) => sum + totals(item.remainingCounts ?? {}), 0),
    warning: results.some((item) => item.status !== "cleaned"),
  });
});

export default router;
