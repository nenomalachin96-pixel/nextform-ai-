import type { RequestHandler, Request } from "express";
import { createHash } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, testDataSessions } from "@workspace/db";
import { getSessionUser, isSessionSecretReady } from "../lib/internalAuth";

type InternalAuthRequest = Request & {
  authUserId?: string;
  authUserEmail?: string;
  testNamespaceUserId?: string;
  testSessionId?: string;
};

export function userId(req: Request) {
  const authReq = req as InternalAuthRequest;
  const id = authReq.testNamespaceUserId ?? authReq.authUserId;
  if (!id) throw new Error("Authentication middleware required");
  return id;
}

export function realUserId(req: Request) {
  const id = (req as InternalAuthRequest).authUserId;
  if (!id) throw new Error("Authentication middleware required");
  return id;
}

export function isTestDataScope(req: Request) {
  return Boolean((req as InternalAuthRequest).testNamespaceUserId);
}

export function testScopeSessionId(req: Request) {
  return (req as InternalAuthRequest).testSessionId;
}

function isTestDataManagementPath(path: string) {
  return path === "/test-data/sessions" || path.startsWith("/test-data/sessions/");
}

function sendAccessError(req: Request, res: Parameters<RequestHandler>[1], status: number, error: string) {
  const rawRequestId = String(req.id ?? "");
  const requestId = /^[A-Za-z0-9_-]{1,64}$/.test(rawRequestId) ? rawRequestId : undefined;
  res.status(status).json({ error, ...(requestId ? { requestId } : {}) });
}

export const privateAccess: RequestHandler = async (req, res, next) => {
  if (!isSessionSecretReady()) {
    sendAccessError(req, res, 503, "AUTH_NOT_CONFIGURED");
    return;
  }
  const user = await getSessionUser(req);
  if (!user) {
    sendAccessError(req, res, 401, "UNAUTHORIZED");
    return;
  }
  (req as InternalAuthRequest).authUserId = user.id;
  (req as InternalAuthRequest).authUserEmail = user.email;

  // Session-management endpoints always operate on the authenticated account.
  // Test scope headers can only select an isolated namespace on normal app APIs.
  if (!isTestDataManagementPath(req.path)) {
    const sessionId = req.get("x-nextform-test-session");
    const scopeToken = req.get("x-nextform-test-scope");
    if (sessionId || scopeToken) {
      if (!sessionId || !scopeToken || sessionId.length > 80 || scopeToken.length > 200) {
          sendAccessError(req, res, 403, "TEST_SCOPE_INVALID");
        return;
      }
      const tokenHash = createHash("sha256").update(scopeToken).digest("hex");
      const [scope] = await db.select({
        namespaceUserId: testDataSessions.namespaceUserId,
        status: testDataSessions.status,
        expiresAt: testDataSessions.expiresAt,
      }).from(testDataSessions).where(and(
        eq(testDataSessions.id, sessionId),
        eq(testDataSessions.ownerUserId, user.id),
        eq(testDataSessions.scopeTokenHash, tokenHash),
      )).limit(1);
      if (!scope || scope.namespaceUserId !== `testdata:${sessionId}` || scope.status !== "active") {
        sendAccessError(req, res, 403, "TEST_SCOPE_INVALID");
        return;
      }
      if (scope.expiresAt.getTime() <= Date.now()) {
        sendAccessError(req, res, 403, "TEST_SESSION_EXPIRED");
        return;
      }
      const [lease] = await db.update(testDataSessions).set({
        activeRequests: sql`${testDataSessions.activeRequests} + 1`,
        lastRequestAt: new Date(),
      }).where(and(
        eq(testDataSessions.id, sessionId),
        eq(testDataSessions.ownerUserId, user.id),
        eq(testDataSessions.scopeTokenHash, tokenHash),
        eq(testDataSessions.status, "active"),
        gt(testDataSessions.expiresAt, new Date()),
      )).returning({ id: testDataSessions.id });
      if (!lease) {
        sendAccessError(req, res, 403, "TEST_SCOPE_INVALID");
        return;
      }
      (req as InternalAuthRequest).testNamespaceUserId = scope.namespaceUserId;
      (req as InternalAuthRequest).testSessionId = sessionId;
      let released = false;
      const releaseTestLease = () => {
        if (released) return;
        released = true;
        void db.update(testDataSessions).set({
          activeRequests: sql`GREATEST(${testDataSessions.activeRequests} - 1, 0)`,
          lastRequestAt: new Date(),
        }).where(eq(testDataSessions.id, sessionId)).catch(() => undefined);
      };
      res.once("finish", releaseTestLease);
      res.once("close", releaseTestLease);
    }
  }

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const fetchSite = req.get("sec-fetch-site");
    if (fetchSite === "cross-site") {
      sendAccessError(req, res, 403, "FORBIDDEN_ORIGIN");
      return;
    }
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const allowedHosts = new Set([
          req.get("host"),
          req.get("x-forwarded-host")?.split(",")[0]?.trim(),
        ].filter(Boolean));
        if (!allowedHosts.has(originHost)) {
          sendAccessError(req, res, 403, "FORBIDDEN_ORIGIN");
          return;
        }
      } catch {
        sendAccessError(req, res, 403, "FORBIDDEN_ORIGIN");
        return;
      }
    }
  }
  next();
};
