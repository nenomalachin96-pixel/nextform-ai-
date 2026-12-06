import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  agentChatMessages, agentChats, authPasswordResetTokens, authRateLimits,
  authSessions, authUsers, db, opportunityActivities, opportunityStageHistory, socialAccounts, socialConnectionStates,
  socialOAuthStates, socialQueueItems, workRecords, workSettings, workUsage,
} from "@workspace/db";
import { clearAuthCookie, createOpaqueToken, getRawSessionToken, getSessionUser, hashPasswordResetToken, hashRateLimitKey, hashSessionToken, isSessionSecretReady, issuePasswordResetToken, issueSession, RESET_TTL_MS } from "../lib/internalAuth";
import { isOutlookSenderReady, passwordResetEmail, sendOutlookEmail } from "../lib/mailer";
import { privateAccess } from "../middlewares/privateAccess";

const router = Router();
const loginWindowMs = 15 * 60 * 1000;
const maxLoginFailures = 5;
const passwordSchema = z.string()
  .min(12).max(72)
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "PASSWORD_WEAK")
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
  if (!isSessionSecretReady()) {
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
    authReady: isSessionSecretReady(),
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
    const weakPassword = parsed.error.issues.some((issue) => issue.path.includes("password"));
    res.status(400).json({ error: weakPassword ? "PASSWORD_WEAK" : "INVALID_SETUP_INPUT" });
    return;
  }
  const [currentOwner] = await db.select({ id: authUsers.id }).from(authUsers).limit(1);
  if (currentOwner) {
    res.status(409).json({ error: "OWNER_ALREADY_CREATED" });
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
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const passwordWithinLimit = Buffer.byteLength(password, "utf8") <= 72;
  const rateKeys = [
    hashRateLimitKey(`email:${email}`),
    hashRateLimitKey(`ip:${req.ip ?? "unknown"}`),
  ];
  if (await Promise.all(rateKeys.map(isLoginBlocked)).then((blocked) => blocked.some(Boolean))) {
    res.status(429).json({ error: "LOGIN_RATE_LIMITED" });
    return;
  }
  const parsedEmail = emailSchema.safeParse(email);
  const [user] = parsedEmail.success
    ? await db.select({ id: authUsers.id, email: authUsers.email, passwordHash: authUsers.passwordHash, role: authUsers.role })
      .from(authUsers).where(eq(authUsers.email, parsedEmail.data)).limit(1)
    : [];
  const targetHash = user?.passwordHash ?? await dummyPasswordHash;
  const passwordMatches = await bcrypt.compare(passwordWithinLimit ? password : "", targetHash) && passwordWithinLimit;
  if (!user || !passwordMatches) {
    await Promise.all(rateKeys.map(recordLoginFailure));
    res.status(401).json({ error: "INVALID_CREDENTIALS" });
    return;
  }
  await db.delete(authRateLimits).where(inArray(authRateLimits.keyHash, rateKeys));
  const expiresAt = await issueSession(req, res, user.id);
  res.json({ authenticated: true, user: { email: user.email, role: user.role }, expiresAt });
});

router.post("/auth/logout", protectPost, async (req, res) => {
  const rawToken = getRawSessionToken(req);
  if (rawToken) {
    await db.delete(authSessions).where(eq(authSessions.tokenHash, hashSessionToken(rawToken)));
  }
  clearAuthCookie(req, res);
  res.status(204).end();
});

// Same answer whether or not the account exists; the email is sent in the
// background so response time does not reveal it either.
router.post("/auth/forgot-password", protectPost, async (req, res) => {
  if (!await isOutlookSenderReady()) {
    res.status(503).json({ error: "EMAIL_NOT_CONFIGURED" });
    return;
  }
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 320) : "";
  const rateKeys = [
    hashRateLimitKey(`forgot-email:${email}`),
    hashRateLimitKey(`forgot-ip:${req.ip ?? "unknown"}`),
  ];
  if (await Promise.all(rateKeys.map(isLoginBlocked)).then((blocked) => blocked.some(Boolean))) {
    res.status(429).json({ error: "RESET_RATE_LIMITED" });
    return;
  }
  await Promise.all(rateKeys.map(recordLoginFailure));
  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success) {
    res.status(400).json({ error: "INVALID_EMAIL" });
    return;
  }
  const baseUrl = (process.env.APP_BASE_URL?.trim() || req.get("origin") || "").replace(/\/+$/, "");
  res.status(202).json({ requested: true });
  void (async () => {
    const [user] = await db.select({ id: authUsers.id }).from(authUsers)
      .where(eq(authUsers.email, parsedEmail.data)).limit(1);
    if (!user) return;
    const { token } = await issuePasswordResetToken(parsedEmail.data);
    const link = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await sendOutlookEmail(user.id, { to: parsedEmail.data, ...passwordResetEmail(link, Math.round(RESET_TTL_MS / 60000)) });
    req.log.info("Password reset email sent");
  })().catch((error) => req.log.error({ message: error instanceof Error ? error.message : String(error) }, "Password reset email failed"));
});

router.post("/auth/reset-password", protectPost, async (req, res) => {
  const schema = z.object({
    token: z.string().min(32).max(128),
    password: passwordSchema,
    confirmPassword: z.string().max(128),
  }).refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"] });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const weakPassword = parsed.error.issues.some((issue) => issue.path.includes("password"));
    res.status(400).json({ error: weakPassword ? "PASSWORD_WEAK" : "INVALID_RESET_INPUT" });
    return;
  }
  const tokenHash = hashPasswordResetToken(parsed.data.token);
  const now = new Date();
  const [candidate] = await db.select({ id: authPasswordResetTokens.id })
    .from(authPasswordResetTokens).where(and(
      eq(authPasswordResetTokens.tokenHash, tokenHash),
      isNull(authPasswordResetTokens.usedAt),
      gt(authPasswordResetTokens.expiresAt, now),
    )).limit(1);
  if (!candidate) {
    clearAuthCookie(req, res);
    res.status(400).json({ error: "RESET_TOKEN_INVALID_OR_EXPIRED" });
    return;
  }
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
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
  const results = [];
  results.push(await tx.selectDistinct({ userId: workRecords.userId }).from(workRecords));
  results.push(await tx.selectDistinct({ userId: workSettings.userId }).from(workSettings));
  results.push(await tx.selectDistinct({ userId: workUsage.userId }).from(workUsage));
  results.push(await tx.selectDistinct({ userId: agentChats.userId }).from(agentChats));
  results.push(await tx.selectDistinct({ userId: agentChatMessages.userId }).from(agentChatMessages));
  results.push(await tx.selectDistinct({ userId: socialAccounts.userId }).from(socialAccounts));
  results.push(await tx.selectDistinct({ userId: socialQueueItems.userId }).from(socialQueueItems));
  results.push(await tx.selectDistinct({ userId: socialConnectionStates.userId }).from(socialConnectionStates));
  results.push(await tx.selectDistinct({ userId: socialOAuthStates.userId }).from(socialOAuthStates));
  results.push(await tx.selectDistinct({ userId: opportunityStageHistory.userId }).from(opportunityStageHistory));
  results.push(await tx.selectDistinct({ userId: opportunityActivities.userId }).from(opportunityActivities));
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
    await tx.delete(authRateLimits).where(lt(authRateLimits.updatedAt, new Date(now.getTime() - 24 * 60 * 60 * 1000)));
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
