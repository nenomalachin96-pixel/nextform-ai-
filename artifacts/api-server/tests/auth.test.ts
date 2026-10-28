import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  authPasswordResetTokens, authRateLimits, authSessions, authUsers, db, pool, workRecords,
} from "@workspace/db";
import { createOpaqueToken, hashPasswordResetToken, hashSessionToken, issuePasswordResetToken } from "../src/lib/internalAuth";

async function main() {
  process.env.NODE_ENV = "test";
  process.env.SESSION_SECRET = "test-only-secret-with-at-least-thirty-two-bytes";
  const [{ default: app }, bcrypt] = await Promise.all([
    import("../src/app"),
    import("bcryptjs"),
  ]);
  const existingUsers = await db.select({ id: authUsers.id }).from(authUsers);
  assert.equal(existingUsers.length, 0, "The dev database should not already have a local owner account");
  const previousRateKeys = new Set((await db.select({ keyHash: authRateLimits.keyHash }).from(authRateLimits)).map((row) => row.keyHash));
  const email = `auth-test-${randomUUID()}@example.test`;
  const password = `T${randomUUID().replaceAll("-", "")}!a9B`;
  const newPassword = `N${randomUUID().replaceAll("-", "")}!z8C`;

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const post = (path: string, body: unknown, cookie?: string) => fetch(`${origin}/api${path}`, {
    method: "POST",
    headers: {
      origin,
      "x-forwarded-proto": "https",
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  let ownerId: string | undefined;
  let secondId: string | undefined;
  try {
    const initial = await fetch(`${origin}/api/auth/status`);
    assert.equal(initial.status, 200);
    const initialState = await initial.json();
    assert.equal(initialState.setupRequired, true);
    assert.equal(initialState.authReady, true);
    assert.equal((await fetch(`${origin}/api/records`)).status, 401, "Private data APIs reject unauthenticated requests");
    assert.equal((await fetch(`${origin}/api/activities`)).status, 401, "The activity list requires authentication");
    assert.equal((await fetch(`${origin}/api/opportunities/unauthenticated/timeline`)).status, 401,
      "Opportunity timelines require authentication");
    assert.equal((await fetch(`${origin}/api/opportunities/unauthenticated/activities`, { method: "POST" })).status, 401,
      "Creating opportunity activities requires authentication");

    const weakSetup = await post("/auth/setup", { email, password: "weak", confirmPassword: "weak" });
    assert.equal(weakSetup.status, 400, "Owner setup enforces strong passwords");

    const setup = await post("/auth/setup", { email, password, confirmPassword: password });
    assert.equal(setup.status, 201);
    assert.equal(setup.headers.get("set-cookie"), null, "Owner creation must return to the login screen, not sign in automatically");
    const afterSetup = await (await fetch(`${origin}/api/auth/status`)).json();
    assert.deepEqual([afterSetup.setupRequired, afterSetup.authenticated], [false, false]);

    const [owner] = await db.select({ id: authUsers.id }).from(authUsers).where(eq(authUsers.email, email)).limit(1);
    assert.ok(owner);
    ownerId = owner.id;
    const preservedRecords = await db.select({ id: workRecords.id }).from(workRecords).where(eq(workRecords.userId, ownerId));
    const badLogin = await post("/auth/login", { email, password: "not-the-password" });
    assert.equal(badLogin.status, 401);
    assert.equal((await badLogin.json()).error, "INVALID_CREDENTIALS", "Login does not reveal whether an email exists");

    const login = await post("/auth/login", { email, password });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get("set-cookie");
    assert.ok(setCookie);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);
    assert.match(setCookie, /Secure/i);
    const cookie = setCookie.split(";")[0];
    const authStatus = await (await fetch(`${origin}/api/auth/status`, { headers: { cookie } })).json();
    assert.equal(authStatus.authenticated, true);
    assert.equal(authStatus.user.email, email);

    const authenticatedRecords = await fetch(`${origin}/api/records`, { headers: { cookie } });
    assert.equal(authenticatedRecords.status, 200);
    assert.equal((await authenticatedRecords.json()).length, preservedRecords.length, "The owner retains access to existing records");
    const authenticatedActivities = await fetch(`${origin}/api/activities`, { headers: { cookie } });
    assert.equal(authenticatedActivities.status, 200, "The owner can access the activity API after login");
    assert.deepEqual(await authenticatedActivities.json(), []);

    secondId = `auth-isolation-${randomUUID()}`;
    const secondEmail = `auth-isolation-${randomUUID()}@example.test`;
    const secondRawToken = createOpaqueToken();
    const now = new Date();
    await db.insert(authUsers).values({
      id: secondId, email: secondEmail, passwordHash: await bcrypt.hash(`Second-${randomUUID()}!a2B`, 12),
    });
    await db.insert(authSessions).values({
      id: randomUUID(), userId: secondId, tokenHash: hashSessionToken(secondRawToken),
      expiresAt: new Date(now.getTime() + 60_000), createdAt: now, lastSeenAt: now,
    });
    const isolated = await fetch(`${origin}/api/records`, { headers: { cookie: `nextform_session=${secondRawToken}` } });
    assert.equal(isolated.status, 200);
    assert.deepEqual(await isolated.json(), [], "A different account cannot read the owner's records");
    await db.update(authSessions).set({ expiresAt: new Date(now.getTime() - 1_000) })
      .where(eq(authSessions.userId, secondId));
    assert.equal((await fetch(`${origin}/api/records`, { headers: { cookie: `nextform_session=${secondRawToken}` } })).status, 401,
      "Expired sessions cannot access private APIs");

    const logout = await post("/auth/logout", {}, cookie);
    assert.equal(logout.status, 204);
    assert.equal((await fetch(`${origin}/api/records`, { headers: { cookie } })).status, 401);

    const issued = await issuePasswordResetToken(email);
    const [storedReset] = await db.select().from(authPasswordResetTokens).where(eq(authPasswordResetTokens.userId, ownerId)).limit(1);
    assert.ok(storedReset);
    assert.equal(storedReset.tokenHash, hashPasswordResetToken(issued.token), "Only a one-way token hash is stored");
    assert.ok(storedReset.expiresAt > new Date());
    const reset = await post("/auth/reset-password", {
      token: issued.token, password: newPassword, confirmPassword: newPassword,
    });
    assert.equal(reset.status, 200);
    assert.equal((await fetch(`${origin}/api/records`, { headers: { cookie } })).status, 401, "Password reset revokes prior sessions");
    assert.equal((await post("/auth/reset-password", {
      token: issued.token, password: newPassword, confirmPassword: newPassword,
    })).status, 400, "A reset token can be used only once");
    assert.equal((await post("/auth/login", { email, password })).status, 401);
    assert.equal((await post("/auth/login", { email, password: newPassword })).status, 200);

    const limitedEmail = `rate-test-${randomUUID()}@example.test`;
    for (let i = 0; i < 5; i++) assert.equal((await post("/auth/login", { email: limitedEmail, password })).status, 401);
    assert.equal((await post("/auth/login", { email: limitedEmail, password })).status, 429, "Login attempts are rate limited");
    console.log("PASS: owner bootstrap, session cookie, private API, user isolation, logout, one-time reset, and login rate limit.");
  } finally {
    await db.delete(authUsers).where(eq(authUsers.email, email));
    if (secondId) await db.delete(authUsers).where(eq(authUsers.id, secondId));
    await db.delete(authPasswordResetTokens).where(inArray(authPasswordResetTokens.userId, [ownerId ?? "", secondId ?? ""]));
    const newRateKeys = (await db.select({ keyHash: authRateLimits.keyHash }).from(authRateLimits))
      .map((row) => row.keyHash).filter((key) => !previousRateKeys.has(key));
    if (newRateKeys.length) await db.delete(authRateLimits).where(inArray(authRateLimits.keyHash, newRateKeys));
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
