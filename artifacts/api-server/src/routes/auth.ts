import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  agentChatMessages, agentChats, authPasswordResetTokens, authRateLimits,
  authSessions, authUsers, db, opportunityStageHistory, socialAccounts, socialConnectionStates,
  socialOAuthStates, socialQueueItems, workRecords, workSettings, workUsage,
} from "@workspace/db";
import { clearAuthCookie, createOpaqueToken, getRawSessionToken, getSessionUser, hashAuthToken, issueSession, setAuthCookie } from "../lib/internalAuth";
import { privateAccess } from "../middlewares/privateAccess";

const router = Router();
const SESSION_SECRET_READY = Boolean(process.env.SESSION_SECRET);
const loginWindowMs = 15 * 60 * 1000;
const maxLoginFailures = 5;
const passwordSchema = z.string()
  .min(12).max(128)
  .regex(/[a-z]/, "PASSWORD_WEAK")
  .regex(/[A-Z]/, "PASSWORD_WEAK")
  .regex(/[0-9]/, "PASSWORD_WEAK")
  .regex(/[^A-Za-z0-9]/, "PASSWORD_WEAK");
const emailSchema = z.string().trim().email().max(320).transform((value) => value.toLowerCase());
const dummyPasswordHash = bcrypt.hash(createOpaqueToken(), 12);

function trustedOrigin(req: Request) {
  if (req.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.get("origin");
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const allowedHosts = new Set([
      req.get("host"),
      req.get("x-forwarded-host")?.split(",")[0]?.trim(),
    ].filter(Boolean));
    return allowedHosts.has(originHost);
  } catch {
    return false;
  }
}

function protectPost(req: Request, res: Response, next: NextFunction) {
  if (!trustedOrigin(req)) {
    res.status(403).json({ error: "FORBIDDEN_ORIGIN" });
    return;
  }
  if (!SESSION_SECRET_READY) {
    res.status(503).json({ error: "AUTH_NOT_CONFIGURED" });
    return;
  }
  next();
}

router.get("/auth/status", async (req, res) => {
  const [owner] = await db.select({ id: authUsers.id }).from(authUsers).limit(1);
  const user = await getSessionUser(req);
  res.json({
    setupRequired: !owner,
    authenticated: Boolean(user),
    user: user ? { email: user.email, role: user.role } : null,
  });
});

router.post("/auth/setup", protectPost, async (req, res) => {
  const schema = z.object({
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string().max(128),
  }).refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"] });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_SETUP_INPUT" });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(610041, 1)`);
    const [existing] = await tx.select({ id: authUsers.id }).from(authUsers).limit(1);
    if (existing) return { error: "OWNER_ALREADY_CREATED" as const };
    const legacyIds = await collectLegacyUserIds(tx);
    if (legacyIds.size > 1) return { error: "LEGACY_USERS_AMBIGUOUS" as const };
    const id = legacyIds.values().next().value ?? randomUUID();
    await tx.insert(authUsers).values({
      id,
      email: parsed.data.email,
      passwordHash,
      role: "owner",
    });
    return { id };
  });
  if ("error" in result) {
    res.status(result.error === "OWNER_ALREADY_CREATED" ? 409 : 409).json({ error: result.error });
    return;
  }
  // Owner creation intentionally does not create a session; the next step is login.
  res.status(201).json({ created: true });
});

router.post("/auth/login", protectPost, async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 320) : "";
  const password = typeof req.body?.password === "string" ? req.body.password.slice(0, 128) : "";
  const keyHash = hashAuthToken(`${req.ip ?? "unknown"}\0${email}`);
  if (await isLoginBlocked(keyHash)) {
    res.status(429).json({ error: "LOGIN_RATE_LIMITED" });
    return;
  }
  const parsedEmail = emailSchema.safeParse(email);
  const [user] = parsedEmail.success
    ? await db.select({ id: authUsers.id, email: authUsers.email, passwordHash: authUsers.passwordHash, role: authUsers.role })
      .from(authUsers).where(eq(authUsers.email, parsedEmail.data)).limit(1)
    : [];
  const targetHash = user?.passwordHash ?? await dummyPasswordHash;
  const passwordMatches = await bcrypt.compare(password, targetHash);
  if (!user || !passwordMatches) {
    await recordLoginFailure(keyHash);
    res.status(401).json({ error: "INVALID_CREDENTIALS" });
    return;
  }
  await db.delete(authRateLimits).where(eq(authRateLimits.keyHash, keyHash));
  const expiresAt = await issueSession(req, res, user.id);
  res.json({ authenticated: true, user: { email: user.email, role: user.role }, expiresAt });
});

router.post("/auth/logout", protectPost, async (req, res) => {
  const rawToken = getRawSessionToken(req);
  if (rawToken) {
    await db.delete(authSessions).where(eq(authSessions.tokenHash, hashAuthToken(rawToken)));
  }
  clearAuthCookie(req, res);
  res.status(204).end();
});

router.post("/auth/reset-password", protectPost, async (req, res) => {
  const schema = z.object({
    token: z.string().min(32).max(128),
    password: passwordSchema,
    confirmPassword: z.string().max(128),
  }).refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"] });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_RESET_INPUT" });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const tokenHash = hashAuthToken(parsed.data.token);
  const now = new Date();
  const completed = await db.transaction(async (tx) => {
    const [reset] = await tx.select().from(authPasswordResetTokens).where(and(
      eq(authPasswordResetTokens.tokenHash, tokenHash),
      isNull(authPasswordResetTokens.usedAt),
      gt(authPasswordResetTokens.expiresAt, now),
    )).for("update").limit(1);
    if (!reset) return false;
    await tx.update(authUsers).set({ passwordHash, updatedAt: now }).where(eq(authUsers.id, reset.userId));
    await tx.update(authPasswordResetTokens).set({ usedAt: now }).where(eq(authPasswordResetTokens.id, reset.id));
    await tx.delete(authSessions).where(eq(authSessions.userId, reset.userId));
    return true;
  });
  clearAuthCookie(req, res);
  if (!completed) {
    res.status(400).json({ error: "RESET_TOKEN_INVALID_OR_EXPIRED" });
    return;
  }
  res.json({ reset: true });
});

router.get("/auth/session", privateAccess, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: "UNAUTHORIZED" });
    return;
  }
  res.json({ user: { email: user.email, role: user.role } });
});

async function collectLegacyUserIds(tx: any): Promise<Set<string>> {
  const results = await Promise.all([
    tx.selectDistinct({ userId: workRecords.userId }).from(workRecords),
    tx.selectDistinct({ userId: workSettings.userId }).from(workSettings),
    tx.selectDistinct({ userId: workUsage.userId }).from(workUsage),
    tx.selectDistinct({ userId: agentChats.userId }).from(agentChats),
    tx.selectDistinct({ userId: agentChatMessages.userId }).from(agentChatMessages),
    tx.selectDistinct({ userId: socialAccounts.userId }).from(socialAccounts),
    tx.selectDistinct({ userId: socialQueueItems.userId }).from(socialQueueItems),
    tx.selectDistinct({ userId: socialConnectionStates.userId }).from(socialConnectionStates),
    tx.selectDistinct({ userId: socialOAuthStates.userId }).from(socialOAuthStates),
    tx.selectDistinct({ userId: opportunityStageHistory.userId }).from(opportunityStageHistory),
  ]);
  return new Set(results.flatMap((rows: Array<{ userId: string }>) => rows.map((row) => row.userId)));
}

async function isLoginBlocked(keyHash: string) {
  const [row] = await db.select({ blockedUntil: authRateLimits.blockedUntil })
    .from(authRateLimits).where(eq(authRateLimits.keyHash, keyHash)).limit(1);
  return Boolean(row?.blockedUntil && row.blockedUntil > new Date());
}

async function recordLoginFailure(keyHash: string) {
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(authRateLimits).values({
      keyHash, attemptCount: 0, windowStartedAt: now, updatedAt: now,
    }).onConflictDoNothing();
    const [row] = await tx.select().from(authRateLimits)
      .where(eq(authRateLimits.keyHash, keyHash)).for("update").limit(1);
    if (!row) return;
    if (row.blockedUntil && row.blockedUntil > now) return;
    const expired = now.getTime() - row.windowStartedAt.getTime() >= loginWindowMs;
    const attemptCount = expired ? 1 : row.attemptCount + 1;
    await tx.update(authRateLimits).set({
      attemptCount,
      windowStartedAt: expired ? now : row.windowStartedAt,
      blockedUntil: attemptCount >= maxLoginFailures ? new Date(now.getTime() + loginWindowMs) : null,
      updatedAt: now,
    }).where(eq(authRateLimits.keyHash, keyHash));
  });
}

export default router;
