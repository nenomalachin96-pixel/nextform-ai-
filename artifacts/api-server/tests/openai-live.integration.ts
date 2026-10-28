import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { authSessions, authUsers, db, workSettings, workUsage, pool } from "@workspace/db";
import { createOpaqueToken, hashSessionToken } from "../src/lib/internalAuth";

const allowedCodes = new Set([
  "OPENAI_NOT_CONFIGURED", "OPENAI_CREDENTIALS", "OPENAI_ACCESS_DENIED",
  "OPENAI_QUOTA_INSUFFICIENT", "OPENAI_RATE_LIMIT", "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_REQUEST_REJECTED", "OPENAI_UNAVAILABLE", "OPENAI_INVALID_RESPONSE",
  "OPENAI_PROVIDER_ERROR", "OPENAI_EMPTY_RESPONSE", "OPENAI_TRUNCATED", "OPENAI_REFUSAL",
  "OPENAI_RESPONSE_FORMAT", "OPENAI_OUTPUT_TRUNCATED", "OPENAI_OUTPUT_REFUSED",
  "OPENAI_USAGE_MISSING", "AI_TIMEOUT", "LOCAL_RATE_LIMIT",
  "UNAUTHORIZED", "AI_REQUEST_FAILED",
]);

async function main() {
  if (process.env.NEXTFORM_OPENAI_LIVE_TEST !== "1") {
    console.log("Skipped: set NEXTFORM_OPENAI_LIVE_TEST=1 to run the one-request live check.");
    return;
  }

  const domain = process.env.REPLIT_DEV_DOMAIN;
  if (!domain) {
    console.log(JSON.stringify({ status: "failed", errorCode: "DEV_DOMAIN_UNAVAILABLE" }));
    process.exitCode = 1;
    await pool.end();
    return;
  }

  const userId = `openai-live-test-${randomUUID()}`;
  const email = `${userId}@example.test`;
  const rawToken = createOpaqueToken();
  const now = new Date();
  let status = "failed";
  let testedAt: string | null = null;
  let errorCode: string | null = null;

  try {
    await db.insert(authUsers).values({ id: userId, email, passwordHash: "temporary-live-test-only" });
    await db.insert(authSessions).values({
      id: randomUUID(),
      userId,
      tokenHash: hashSessionToken(rawToken),
      expiresAt: new Date(now.getTime() + 2 * 60 * 1000),
      createdAt: now,
      lastSeenAt: now,
    });

    const baseUrl = `https://${domain}`;
    const response = await fetch(`${baseUrl}/api/connection/test`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: `nextform_session=${rawToken}`,
      },
      body: "{}",
      signal: AbortSignal.timeout(75_000),
    });
    let payload: { status?: unknown; testedAt?: unknown; error?: unknown } = {};
    try {
      payload = await response.json() as typeof payload;
    } catch {
      // Do not print provider or proxy response bodies.
    }
    if (payload.status === "success" && typeof payload.testedAt === "string") {
      status = "success";
      testedAt = payload.testedAt;
    } else {
      const code = typeof payload.error === "string" ? payload.error : "";
      errorCode = allowedCodes.has(code) ? code : "AI_REQUEST_FAILED";
      testedAt = new Date().toISOString();
      process.exitCode = 1;
    }
  } catch {
    errorCode = "LIVE_CHECK_FAILED";
    testedAt = new Date().toISOString();
    process.exitCode = 1;
  } finally {
    try {
      await db.delete(workUsage).where(eq(workUsage.userId, userId));
      await db.delete(workSettings).where(eq(workSettings.userId, userId));
      await db.delete(authSessions).where(eq(authSessions.userId, userId));
      await db.delete(authUsers).where(eq(authUsers.id, userId));
    } catch {
      errorCode = "TEST_CLEANUP_FAILED";
      status = "failed";
      process.exitCode = 1;
    }
    console.log(JSON.stringify({ status, testedAt, errorCode }));
    await pool.end();
  }
}

main().catch(async () => {
  console.log(JSON.stringify({ status: "failed", testedAt: new Date().toISOString(), errorCode: "LIVE_CHECK_FAILED" }));
  process.exitCode = 1;
  await pool.end();
});
