import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { and, eq, gt, lte } from "drizzle-orm";
import { authPasswordResetTokens, authSessions, authUsers, db } from "@workspace/db";

export const AUTH_COOKIE = "nextform_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_TTL_MS =15 * 60 * 1000;

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error("SESSION_SECRET_REQUIRED");
  return secret;
}

export function isSessionSecretReady() {
  const secret = process.env.SESSION_SECRET;
  return Boolean(secret && Buffer.byteLength(secret) >= 32);
}

export function createOpaqueToken() {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string) {
  return hashWithPurpose("session", token);
}

export function hashPasswordResetToken(token: string) {
  return hashWithPurpose("password-reset", token);
}

export function hashRateLimitKey(key: string) {
  return hashWithPurpose("login-rate-limit", key);
}

function hashWithPurpose(purpose: string, value: string) {
  return createHmac("sha256", sessionSecret()).update(`nextform-auth:v1:${purpose}\0`).update(value).digest("hex");
}

export function authCookieOptions(req: Request) {
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || req.secure || forwardedProto === "https",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_MS,
  };
}

export function setAuthCookie(req: Request, res: Response, token: string) {
  res.cookie(AUTH_COOKIE, token, authCookieOptions(req));
}

export function clearAuthCookie(req: Request, res: Response) {
  const { maxAge: _maxAge, ...options } = authCookieOptions(req);
  res.clearCookie(AUTH_COOKIE, options);
}

export function getRawSessionToken(req: Request) {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const value = cookies?.[AUTH_COOKIE];
  return typeof value === "string" && value.length <= 128 ? value : null;
}

export async function getSessionUser(req: Request) {
  const rawToken = getRawSessionToken(req);
  if (!rawToken || !isSessionSecretReady()) return null;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const [session] = await db.select({
    userId: authSessions.userId,
    sessionId: authSessions.id,
  }).from(authSessions).where(and(
    eq(authSessions.tokenHash, tokenHash),
    gt(authSessions.expiresAt, now),
  )).limit(1);
  if (!session) return null;
  const [user] = await db.select({
    id: authUsers.id,
    email: authUsers.email,
    role: authUsers.role,
  }).from(authUsers).where(eq(authUsers.id, session.userId)).limit(1);
  return user ?? null;
}

export async function issueSession(req: Request, res: Response, userId: string) {
  const rawToken = createOpaqueToken();
  const now = new Date();
  await db.delete(authSessions).where(and(
    eq(authSessions.userId, userId),
    lte(authSessions.expiresAt, now),
  ));
  await db.insert(authSessions).values({
    id: randomUUID(),
    userId,
    tokenHash: hashSessionToken(rawToken),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    createdAt: now,
    lastSeenAt: now,
  });
  setAuthCookie(req, res, rawToken);
  return new Date(now.getTime() + SESSION_TTL_MS);
}

export async function issuePasswordResetToken(email: string) {
  const normalizedEmail = email.trim().toLowerCase();
  const [user] = await db.select({ id: authUsers.id }).from(authUsers)
    .where(eq(authUsers.email, normalizedEmail)).limit(1);
  if (!user) throw new Error("AUTH_USER_NOT_FOUND");

  const rawToken = createOpaqueToken();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.delete(authPasswordResetTokens).where(eq(authPasswordResetTokens.userId, user.id));
    await tx.insert(authPasswordResetTokens).values({
      id: randomUUID(),
      userId: user.id,
      tokenHash: hashPasswordResetToken(rawToken),
      expiresAt: new Date(now.getTime() + RESET_TTL_MS),
      createdAt: now,
    });
  });
  return { token: rawToken, expiresAt: new Date(now.getTime() + RESET_TTL_MS) };
}
