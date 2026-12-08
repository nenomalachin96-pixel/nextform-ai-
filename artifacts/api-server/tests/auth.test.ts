import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  agentChatMessages, agentChats, authPasswordResetTokens, authRateLimits, authSessions, authUsers, db, documentAttachments,
  domainEvents, integrationConnections, opportunityActivities, opportunityStageHistory, pool, webhookDeliveries, workRecords,
  workSettings,
} from "@workspace/db";
import { createOpaqueToken, hashPasswordResetToken, hashSessionToken, issuePasswordResetToken } from "../src/lib/internalAuth";

async function main() {
  if (process.env.NEXTFORM_ISOLATED_DATABASE !== "1") {
    throw new Error("authentication persistence suite requires NEXTFORM_ISOLATED_DATABASE=1");
  }
  const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
  if (!["127.0.0.1", "localhost", "::1"].includes(databaseUrl.hostname)) {
    throw new Error("authentication persistence suite requires a loopback PostgreSQL database");
  }
  process.env.NODE_ENV = "test";
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_PROVIDER;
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
  const emailedPassword = `M${randomUUID().replaceAll("-", "")}#y7D`;

  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const api = (path: string, method = "GET", body?: unknown, cookie?: string) => fetch(`${origin}/api${path}`, {
    method,
    headers: {
      origin,
      "x-forwarded-proto": "https",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const post = (path: string, body: unknown, cookie?: string) => api(path, "POST", body, cookie);
  let ownerId: string | undefined;
  let secondId: string | undefined;
  try {
    const initial = await fetch(`${origin}/api/auth/status`);
    assert.equal(initial.status, 200);
    const initialState = await initial.json();
    assert.equal(initialState.setupRequired, true);
    assert.equal(initialState.authReady, true);

    const originalSessionSecret = process.env.SESSION_SECRET;
    try {
      process.env.SESSION_SECRET = "too-short";
      const unavailableStatus = await (await fetch(`${origin}/api/auth/status`)).json();
      assert.equal(unavailableStatus.authReady, false, "status reports incomplete auth configuration");
      assert.equal((await fetch(`${origin}/api/records`)).status, 503,
        "private APIs fail closed when the session secret is unavailable");
      assert.equal((await post("/auth/login", { email, password })).status, 503,
        "login fails explicitly when the session secret is unavailable");
      assert.equal((await post("/auth/setup", { email, password, confirmPassword: password })).status, 503,
        "owner setup fails explicitly when the session secret is unavailable");
    } finally {
      if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = originalSessionSecret;
    }

    const hostileOriginHeaders = {
      origin: "https://attacker.example",
      "sec-fetch-site": "cross-site",
      "content-type": "application/json",
    };
    const hostileSetup = await fetch(`${origin}/api/auth/setup`, {
      method: "POST",
      headers: hostileOriginHeaders,
      body: JSON.stringify({ email, password, confirmPassword: password }),
    });
    assert.equal(hostileSetup.status, 403, "owner setup rejects cross-site origins");
    assert.equal((await hostileSetup.json()).error, "FORBIDDEN_ORIGIN");
    const hostileLogin = await fetch(`${origin}/api/auth/login`, {
      method: "POST",
      headers: hostileOriginHeaders,
      body: JSON.stringify({ email, password }),
    });
    assert.equal(hostileLogin.status, 403, "login rejects cross-site origins");
    assert.equal((await hostileLogin.json()).error, "FORBIDDEN_ORIGIN");

    assert.equal((await fetch(`${origin}/api/records`)).status, 401, "Private data APIs reject unauthenticated requests");
    assert.equal((await fetch(`${origin}/api/settings`)).status, 401, "Language preferences require authentication");
    assert.equal((await fetch(`${origin}/api/documents`)).status, 401, "Private document metadata requires authentication");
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
    let cookie = setCookie.split(";")[0];
    const authStatus = await (await fetch(`${origin}/api/auth/status`, { headers: { cookie } })).json();
    assert.equal(authStatus.authenticated, true);
    assert.equal(authStatus.user.email, email);

    const initialSettings = await (await api("/settings", "GET", undefined, cookie)).json() as {
      language: string; model: string; maxTokens: number; maxMonthlyTokens: number;
    };
    assert.equal(initialSettings.language, "it");
    const spanishSettings = await api("/settings", "PUT", {
      language: "es", model: initialSettings.model, maxTokens: initialSettings.maxTokens,
      maxMonthlyTokens: initialSettings.maxMonthlyTokens,
    }, cookie);
    assert.equal(spanishSettings.status, 200);
    assert.equal((await spanishSettings.json()).language, "es");

    const authenticatedRecords = await fetch(`${origin}/api/records`, { headers: { cookie } });
    assert.equal(authenticatedRecords.status, 200);
    assert.equal((await authenticatedRecords.json()).length, preservedRecords.length, "The owner retains access to existing records");
    const promptResponse = await post("/records", {
      kind: "prompt", title: "Isolated persistent prompt", content: "First saved version",
    }, cookie);
    assert.equal(promptResponse.status, 201);
    const prompt = await promptResponse.json() as { id: string; content: string; versions: Array<{ content: string }> };
    const promptUpdate = await api(`/records/${prompt.id}`, "PUT", {
      kind: "prompt", title: "Updated persistent prompt", content: "Second saved version",
    }, cookie);
    assert.equal(promptUpdate.status, 200);
    assert.deepEqual((await promptUpdate.json() as typeof prompt).versions.map((version) => version.content),
      ["First saved version", "Second saved version"]);
    const anonymousPromptWrite = await api(`/records/${prompt.id}`, "PUT", {
      kind: "prompt", title: "Anonymous overwrite", content: "Must not persist",
    });
    assert.equal(anonymousPromptWrite.status, 401, "Anonymous requests cannot update persistent records");
    const anonymousPromptCreate = await post("/records", {
      kind: "prompt", title: "Anonymous record", content: "Must not persist",
    });
    assert.equal(anonymousPromptCreate.status, 401, "Anonymous requests cannot create records");
    const anonymousSettingsWrite = await api("/settings", "PUT", {
      language: "it", model: initialSettings.model, maxTokens: initialSettings.maxTokens,
      maxMonthlyTokens: initialSettings.maxMonthlyTokens,
    });
    assert.equal(anonymousSettingsWrite.status, 401, "Anonymous requests cannot change language preferences");
    assert.equal((await (await api("/settings", "GET", undefined, cookie)).json()).language, "es",
      "Rejected anonymous preference writes leave the owner's setting unchanged");

    const agentResponse = await post("/records", {
      kind: "agent", title: "Isolated persistent chat", content: "Answer briefly.", agentType: "conversational",
    }, cookie);
    assert.equal(agentResponse.status, 201);
    const agent = await agentResponse.json() as { id: string };
    const openedChat = await post(`/agents/${agent.id}/chat`, {}, cookie);
    assert.equal(openedChat.status, 200);
    assert.deepEqual((await openedChat.json()).messages, []);
    const anonymousChatRead = await api(`/agents/${agent.id}/chat`);
    assert.equal(anonymousChatRead.status, 401, "Anonymous requests cannot read persistent conversations");
    const anonymousChatOpen = await post(`/agents/${agent.id}/chat`, {});
    assert.equal(anonymousChatOpen.status, 401, "Anonymous requests cannot create conversations");
    const anonymousChatSend = await post(`/agents/${agent.id}/chat/messages`, { content: "Anonymous message" });
    assert.equal(anonymousChatSend.status, 401, "Anonymous requests cannot write conversation messages");

    const originalNodeEnv = process.env.NODE_ENV;
    const originalProvider = process.env.AI_PROVIDER;
    const originalFetch = globalThis.fetch;
    let externalProviderCalls = 0;
    process.env.NODE_ENV = "development";
    process.env.AI_PROVIDER = "mock";
    globalThis.fetch = async (input, init) => {
      if (String(input).startsWith("https://api.openai.com/")) {
        externalProviderCalls++;
        throw new Error("External AI requests are forbidden in the persistence test");
      }
      return originalFetch(input, init);
    };
    try {
      const sent = await post(`/agents/${agent.id}/chat/messages`, { content: "Persistent test question" }, cookie);
      assert.equal(sent.status, 200);
      const turn = await sent.json() as {
        userMessage: { content: string };
        assistantMessage: { content: string; status: string };
      };
      assert.equal(turn.userMessage.content, "Persistent test question");
      assert.equal(turn.assistantMessage.status, "complete");
      assert.match(turn.assistantMessage.content, /^\[SVILUPPO MOCK\]/);
      assert.equal(externalProviderCalls, 0, "The chat test uses only the local mock provider");
    } finally {
      globalThis.fetch = originalFetch;
      process.env.NODE_ENV = originalNodeEnv ?? "test";
      if (originalProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = originalProvider;
    }

    const hostileLogout = await fetch(`${origin}/api/auth/logout`, {
      method: "POST",
      headers: { ...hostileOriginHeaders, cookie },
      body: "{}",
    });
    assert.equal(hostileLogout.status, 403, "logout rejects cross-site origins");
    assert.equal((await fetch(`${origin}/api/records`, { headers: { cookie } })).status, 200,
      "a rejected cross-site logout does not revoke the session");
    const authenticatedActivities = await fetch(`${origin}/api/activities`, { headers: { cookie } });
    assert.equal(authenticatedActivities.status, 200, "The owner can access the activity API after login");
    assert.deepEqual(await authenticatedActivities.json(), []);

    const opportunityResponse = await post("/records", {
      kind: "opportunity",
      title: "Isolated persistence opportunity",
      source: "manual",
      status: "new",
      nextAction: "Review synthetic request",
      nextActionDate: "2026-11-12",
    }, cookie);
    assert.equal(opportunityResponse.status, 201);
    const opportunity = await opportunityResponse.json() as { id: string };
    const clientTitle = `Isolated opportunity client ${randomUUID()}`;
    const clientResponse = await post("/records", {
      kind: "client",
      title: clientTitle,
      source: "authenticated test fixture",
    }, cookie);
    assert.equal(clientResponse.status, 201);
    const client = await clientResponse.json() as { id: string };
    const updatedOpportunityTitle = `Isolated persistence opportunity updated ${randomUUID()}`;
    const opportunityUpdate = await api(`/records/${opportunity.id}`, "PUT", {
      kind: "opportunity",
      title: updatedOpportunityTitle,
      clientId: client.id,
      source: "authenticated test fixture",
      status: "qualified",
      nextAction: "Review the isolated opportunity",
      nextActionDate: "2026-11-13",
    }, cookie);
    assert.equal(opportunityUpdate.status, 200, "An authenticated owner can update an opportunity");
    const updatedOpportunity = await opportunityUpdate.json() as {
      id: string; title: string; kind: string; clientId?: string; status: string;
    };
    assert.deepEqual(
      [updatedOpportunity.id, updatedOpportunity.kind, updatedOpportunity.title, updatedOpportunity.clientId, updatedOpportunity.status],
      [opportunity.id, "opportunity", updatedOpportunityTitle, client.id, "qualified"],
      "The opportunity edit persists its linked client and stage",
    );
    const opportunitySearch = await api(
      `/records?kind=opportunity&search=${encodeURIComponent(updatedOpportunityTitle)}`,
      "GET",
      undefined,
      cookie,
    );
    assert.equal(opportunitySearch.status, 200);
    assert.deepEqual(
      ((await opportunitySearch.json()) as Array<{ id: string }>).map((record) => record.id),
      [opportunity.id],
      "An authenticated opportunity search returns the matching updated record",
    );
    const activityResponse = await post(`/opportunities/${opportunity.id}/activities`, {
      type: "follow_up",
      title: "Isolated persistence follow-up",
      description: "Synthetic account isolation check",
      dueDate: "2026-11-13",
      priority: "normal",
    }, cookie);
    assert.equal(activityResponse.status, 201);
    const activity = await activityResponse.json() as { id: string };
    const documentId = randomUUID();
    await db.insert(documentAttachments).values({
      userId: ownerId,
      id: documentId,
      entityKind: "opportunity",
      entityId: opportunity.id,
      fileName: "isolated-proof.pdf",
      category: "invoice",
      documentDate: "2026-11-12",
      description: "Synthetic persistence fixture",
      mimeType: "application/pdf",
      fileSize: 1,
      objectPath: `/private/test/${documentId}`,
      status: "ready",
    });
    assert.equal((await api(`/documents/${documentId}`, "DELETE")).status, 401,
      "An anonymous request cannot delete a private document");
    assert.equal((await db.select({ id: documentAttachments.id }).from(documentAttachments)
      .where(eq(documentAttachments.id, documentId))).length, 1,
      "Rejected anonymous document deletion leaves the owner's file metadata untouched");
    assert.ok(((await (await api("/records?kind=opportunity", "GET", undefined, cookie)).json()) as Array<{ id: string }>)
      .some((item) => item.id === opportunity.id), "The created opportunity can be read back from PostgreSQL");
    assert.equal(((await (await api(`/activities?opportunityId=${opportunity.id}`, "GET", undefined, cookie)).json()) as Array<{ id: string }>)[0]?.id,
      activity.id, "The activity is linked to the persisted opportunity");
    assert.deepEqual(
      ((await (await api(`/documents?opportunityId=${opportunity.id}`, "GET", undefined, cookie)).json()) as Array<{ id: string }>).map((item) => item.id),
      [documentId],
      "The private document metadata persists and is linked to the opportunity",
    );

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
    const secondCookie = `nextform_session=${secondRawToken}`;
    const secondSettings = await api("/settings", "GET", undefined, secondCookie);
    assert.equal(secondSettings.status, 200);
    assert.equal((await secondSettings.json()).language, "it",
      "A second account receives its own Italian preference instead of the owner's Spanish value");
    const isolated = await api("/records", "GET", undefined, secondCookie);
    assert.equal(isolated.status, 200);
    assert.deepEqual(await isolated.json(), [], "A different account cannot read the owner's records");
    const crossAccountClientReference = await post("/records", {
      kind: "opportunity",
      title: `Cross-account client reference ${randomUUID()}`,
      clientId: client.id,
      source: "authenticated test fixture",
      status: "qualified",
      nextAction: "Review the isolated opportunity",
      nextActionDate: "2026-11-13",
    }, secondCookie);
    assert.equal(crossAccountClientReference.status, 400,
      "A second account cannot link an opportunity to another account's client");
    assert.equal((await crossAccountClientReference.json()).error, "INVALID_REFERENCE");
    const missingClientReference = await post("/records", {
      kind: "opportunity",
      title: `Missing client reference ${randomUUID()}`,
      clientId: randomUUID(),
      source: "authenticated test fixture",
      status: "qualified",
      nextAction: "Review the isolated opportunity",
      nextActionDate: "2026-11-13",
    }, cookie);
    assert.equal(missingClientReference.status, 400, "An opportunity cannot link to a missing client");
    assert.equal((await missingClientReference.json()).error, "INVALID_REFERENCE");
    const ownerOpportunityRows = await api("/records?kind=opportunity", "GET", undefined, cookie);
    const ownerOpportunities = await ownerOpportunityRows.json() as Array<{
      id: string; title: string; clientId?: string; status: string;
    }>;
    assert.ok(ownerOpportunities.some((record) =>
      record.id === opportunity.id && record.title === updatedOpportunityTitle
      && record.clientId === client.id && record.status === "qualified"),
    "Rejected cross-account and missing-client references do not alter the owner's opportunity");
    assert.equal((await api(`/records/${prompt.id}`, "PUT", {
      kind: "prompt", title: "Cross-account overwrite", content: "Must not persist",
    }, secondCookie)).status, 404, "A different account cannot update the owner's record");
    assert.equal((await api(`/agents/${agent.id}/chat`, "GET", undefined, secondCookie)).status, 404,
      "A different account cannot read the owner's conversation");
    assert.equal((await api(`/agents/${agent.id}/chat`, "POST", {}, secondCookie)).status, 404,
      "A different account cannot open the owner's conversation");
    assert.equal((await api(`/agents/${agent.id}/chat/messages`, "POST", {
      content: "Cross-account message",
    }, secondCookie)).status, 404, "A different account cannot write to the owner's conversation");
    assert.equal((await api(`/agents/${agent.id}/chat`, "GET", undefined, cookie)).status, 200);
    assert.equal(((await (await api(`/agents/${agent.id}/chat`, "GET", undefined, cookie)).json()).messages as unknown[]).length, 2,
      "Rejected anonymous and cross-account requests do not add messages");
    assert.equal((await api(`/opportunities/${opportunity.id}/history`, "GET", undefined, secondCookie)).status, 404,
      "Opportunity history is scoped to the owning workspace");
    assert.equal((await api(`/opportunities/${opportunity.id}/timeline`, "GET", undefined, secondCookie)).status, 404,
      "Opportunity timelines are scoped to the owning workspace");
    assert.deepEqual(await (await api(`/activities?opportunityId=${opportunity.id}`, "GET", undefined, secondCookie)).json(), [],
      "A different workspace cannot list the opportunity's activities");
    assert.equal((await post(`/opportunities/${opportunity.id}/activities`, {
      type: "call", title: "Cross-workspace attempt", dueDate: "2026-11-14",
    }, secondCookie)).status, 404, "An activity cannot be attached to another workspace's opportunity");
    assert.equal((await api(`/activities/${activity.id}`, "PUT", {
      type: "follow_up", title: "Cross-workspace attempt", description: "", dueDate: "2026-11-13",
      status: "completed", priority: "normal",
    }, secondCookie)).status, 404, "Another workspace cannot update the activity");
    assert.equal((await api(`/activities/${activity.id}`, "DELETE", undefined, secondCookie)).status, 404,
      "Another workspace cannot delete the activity");
    assert.deepEqual(await (await api(`/documents?opportunityId=${opportunity.id}`, "GET", undefined, secondCookie)).json(), [],
      "Document listing is scoped to the authenticated workspace");
    assert.equal((await api(`/documents/${documentId}/file`, "GET", undefined, secondCookie)).status, 404,
      "A private document cannot be previewed from another workspace");
    assert.equal((await api(`/documents/${documentId}/download`, "GET", undefined, secondCookie)).status, 404,
      "A private document cannot be downloaded from another workspace");
    assert.equal((await post("/documents", {
      fileName: "cross-workspace.pdf", fileSize: 1, entityKind: "opportunity",
      entityId: opportunity.id, category: "invoice", documentDate: "2026-11-12",
    }, secondCookie)).status, 404, "Document uploads cannot be linked to another workspace's record");
    assert.equal((await api(`/documents/${documentId}`, "DELETE", undefined, secondCookie)).status, 204,
      "Cross-workspace document deletion is indistinguishable from an absent id");
    assert.equal((await db.select({ id: documentAttachments.id }).from(documentAttachments)
      .where(eq(documentAttachments.id, documentId))).length, 1,
      "An unauthorized document deletion leaves the owning workspace's row intact");
    await db.update(authSessions).set({ expiresAt: new Date(now.getTime() - 1_000) })
      .where(eq(authSessions.userId, secondId));
    assert.equal((await api("/records", "GET", undefined, secondCookie)).status, 401,
      "Expired sessions cannot access private APIs");
    assert.equal((await api("/activities", "GET", undefined, secondCookie)).status, 401);
    assert.equal((await api("/documents", "GET", undefined, secondCookie)).status, 401);

    const logout = await post("/auth/logout", {}, cookie);
    assert.equal(logout.status, 204);
    assert.equal((await fetch(`${origin}/api/records`, { headers: { cookie } })).status, 401);
    const relogin = await post("/auth/login", { email, password });
    assert.equal(relogin.status, 200);
    const reloginCookie = relogin.headers.get("set-cookie");
    assert.ok(reloginCookie);
    cookie = reloginCookie.split(";")[0];
    assert.equal((await (await api("/settings", "GET", undefined, cookie)).json()).language, "es",
      "The owner's Spanish preference persists across logout and a new login");
    const reloadedPrompt = ((await (await api("/records", "GET", undefined, cookie)).json()) as Array<{
      id: string; title: string; content: string; versions: Array<{ content: string }>;
    }>).find((record) => record.id === prompt.id);
    assert.ok(reloadedPrompt);
    assert.equal(reloadedPrompt.title, "Updated persistent prompt");
    assert.equal(reloadedPrompt.content, "Second saved version");
    assert.deepEqual(reloadedPrompt.versions.map((version) => version.content),
      ["First saved version", "Second saved version"],
      "Record creation and updates persist across logout and a new login");
    const reloadedChat = await api(`/agents/${agent.id}/chat`, "GET", undefined, cookie);
    assert.equal(reloadedChat.status, 200);
    const reloadedMessages = (await reloadedChat.json()).messages as Array<{ role: string; content: string }>;
    assert.deepEqual(reloadedMessages.map((message) => message.role), ["user", "assistant"]);
    assert.equal(reloadedMessages[0]?.content, "Persistent test question");
    assert.match(reloadedMessages[1]?.content ?? "", /^\[SVILUPPO MOCK\]/,
      "Conversation messages persist across logout and a new login");
    assert.ok(((await (await api("/records?kind=opportunity", "GET", undefined, cookie)).json()) as Array<{ id: string }>)
      .some((item) => item.id === opportunity.id),
    "Opportunity data persists across logout and a new authenticated session");
    assert.equal(((await (await api(`/activities?opportunityId=${opportunity.id}`, "GET", undefined, cookie)).json()) as Array<{ id: string }>)[0]?.id,
      activity.id, "Activity data persists across login sessions");
    assert.deepEqual(
      ((await (await api(`/documents?opportunityId=${opportunity.id}`, "GET", undefined, cookie)).json()) as Array<{ id: string }>).map((item) => item.id),
      [documentId],
      "Document metadata persists across login sessions",
    );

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

    // Password recovery by email through the connected Outlook (Graph call intercepted, never sent).
    assert.equal((await post("/auth/forgot-password", { email })).status, 503, "Forgot password needs Outlook connected with Mail.Send");
    const { encryptProviderToken } = await import("../src/lib/integrationProviders");
    const fakeAccess = encryptProviderToken("graph-test-token", "microsoft_graph");
    await db.insert(integrationConnections).values({
      userId: ownerId!, provider: "microsoft_graph", status: "connected", externalAccountId: "test-account",
      scopes: ["Mail.Read", "Mail.Send"], accessTokenCiphertext: fakeAccess.ciphertext, accessTokenIv: fakeAccess.iv,
      accessTokenTag: fakeAccess.tag, tokenExpiresAt: new Date(Date.now() + 3600_000), connectedAt: new Date(),
    });
    const realFetch = globalThis.fetch;
    const sentMails: Array<{ to: string[]; text: string; auth: string; attachments: Array<{ contentId: string; isInline: boolean; contentBytes: string }> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "https://graph.microsoft.com/v1.0/me/sendMail") {
        const { message } = JSON.parse(String(init?.body));
        sentMails.push({
          to: message.toRecipients.map((r: { emailAddress: { address: string } }) => r.emailAddress.address),
          text: message.body.content.replaceAll("&amp;", "&"),
          auth: String((init?.headers as Record<string, string>).Authorization),
          attachments: message.attachments ?? [],
        });
        return new Response(null, { status: 202 });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const unknown = await post("/auth/forgot-password", { email: `nobody-${randomUUID()}@example.test` });
      const known = await post("/auth/forgot-password", { email: email.toUpperCase() });
      assert.equal(unknown.status, 202);
      assert.equal(known.status, 202, "Same answer whether or not the account exists");
      assert.deepEqual(await unknown.json(), await known.json());
      for (let i = 0; i < 50 && sentMails.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(sentMails.length, 1, "Only the existing account gets an email");
      assert.deepEqual(sentMails[0].to, [email]);
      assert.equal(sentMails[0].auth, "Bearer graph-test-token", "Sent with the owner's Outlook token");
      const mailedToken = /reset-password\?token=([^\s&"<]+)/.exec(sentMails[0].text)?.[1];
      assert.ok(mailedToken, "Email contains the reset link");
      assert.equal((await post("/auth/reset-password", {
        token: decodeURIComponent(mailedToken), password: emailedPassword, confirmPassword: emailedPassword,
      })).status, 200, "The emailed link resets the password");
      const mailLogin = await post("/auth/login", { email, password: emailedPassword });
      assert.equal(mailLogin.status, 200);
      const mailCookie = mailLogin.headers.get("set-cookie")!.split(";")[0];

      // Sending a draft to a client from the connected Outlook.
      const draftMail = { to: "cliente@example.test", subject: "Oferta", body: "Hola,\nadjunto la oferta." };
      assert.equal((await post("/integration-hub/outlook-email/send", draftMail)).status, 401, "Sending requires a session");
      assert.equal((await post("/integration-hub/outlook-email/send", draftMail, mailCookie)).status, 400, "Sending requires explicit confirmation");
      const savedSignature = await api("/integration-hub/outlook-email/signature", "PUT", { signature: "Stefano <M>\nNEXTFORM AI" }, mailCookie);
      assert.equal(savedSignature.status, 200);
      assert.equal((await (await api("/integration-hub/outlook-email/signature", "GET", undefined, mailCookie)).json()).signature, "Stefano <M>\nNEXTFORM AI");
      const sent = await post("/integration-hub/outlook-email/send", { ...draftMail, confirmed: true }, mailCookie);
      assert.equal(sent.status, 200);
      assert.equal(sentMails.length, 2);
      assert.deepEqual(sentMails[1].to, ["cliente@example.test"]);
      assert.ok(sentMails[1].text.includes("Hola,<br>\nadjunto la oferta."), "Draft line breaks become <br>");
      assert.ok(sentMails[1].text.includes("Stefano &lt;M&gt;<br>\nNEXTFORM AI"), "Saved signature is escaped and added under the logo");
      assert.ok(sentMails[1].text.indexOf("cid:nextform-logo") < sentMails[1].text.indexOf("Stefano"), "Signature comes after the logo");

      // Draft email with an uploaded document attached (owner's ready documents only, size-capped).
      const { mkdtemp, writeFile } = await import("node:fs/promises");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");
      process.env.PRIVATE_OBJECT_DIR ??= "attachment-test";
      process.env.NEXTFORM_TEST_STORAGE_DIR = await mkdtemp(join(tmpdir(), "nextform-attach-"));
      const { PrivateObjectStorage } = await import("../src/lib/privateObjectStorage");
      const docStorage = new PrivateObjectStorage();
      const pdfBytes = Buffer.from("%PDF-1.4\n% NEXTFORM offer\n%%EOF\n");
      const addDoc = async (owner: string, size: number, status = "ready") => {
        const id = randomUUID();
        await writeFile(join(process.env.NEXTFORM_TEST_STORAGE_DIR!, `${id}.bin`), pdfBytes);
        await db.insert(documentAttachments).values({
          userId: owner, id, entityKind: "client", entityId: randomUUID(), fileName: "Oferta 2026.pdf", category: "offer",
          documentDate: "2026-12-08", mimeType: "application/pdf", fileSize: size, objectPath: docStorage.makeObjectPath(id), status,
        });
        return id;
      };
      const ownDoc = await addDoc(ownerId!, pdfBytes.length);
      const withAttachment = await post("/integration-hub/outlook-email/send", { ...draftMail, attachmentIds: [ownDoc], confirmed: true }, mailCookie);
      assert.equal(withAttachment.status, 200);
      assert.equal((await withAttachment.json()).attachmentCount, 1);
      const attachedMail = sentMails[sentMails.length - 1]!;
      assert.equal(attachedMail.attachments.length, 2, "Logo plus the selected document");
      const fileAttachment = attachedMail.attachments[1] as unknown as { name: string; contentType: string; contentBytes: string; isInline?: boolean };
      assert.equal(fileAttachment.name, "Oferta 2026.pdf");
      assert.equal(fileAttachment.contentType, "application/pdf");
      assert.ok(!fileAttachment.isInline, "Documents are regular attachments");
      assert.ok(Buffer.from(fileAttachment.contentBytes, "base64").equals(pdfBytes), "Attachment carries the stored file bytes");
      const sentBefore = sentMails.length;
      const otherDoc = await addDoc(secondId!, pdfBytes.length);
      assert.equal((await post("/integration-hub/outlook-email/send", { ...draftMail, attachmentIds: [otherDoc], confirmed: true }, mailCookie)).status, 404, "Another user's document cannot be attached");
      const pendingDoc = await addDoc(ownerId!, pdfBytes.length, "pending");
      assert.equal((await post("/integration-hub/outlook-email/send", { ...draftMail, attachmentIds: [pendingDoc], confirmed: true }, mailCookie)).status, 404, "Unfinished uploads cannot be attached");
      const hugeDoc = await addDoc(ownerId!, 4 * 1024 * 1024);
      assert.equal((await post("/integration-hub/outlook-email/send", { ...draftMail, attachmentIds: [hugeDoc], confirmed: true }, mailCookie)).status, 413, "Attachments over 3 MB are refused before sending");
      assert.equal(sentMails.length, sentBefore, "Refused attachments never reach Graph");

      for (const mail of sentMails) {
        assert.ok(mail.text.includes('src="cid:nextform-logo"'), "Every email shows the NEXTFORM logo");
        assert.ok(mail.attachments.length >= 1);
        assert.equal(mail.attachments[0].contentId, "nextform-logo");
        assert.equal(mail.attachments[0].isInline, true);
        assert.ok(Buffer.from(mail.attachments[0].contentBytes, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), "Logo is a JPEG");
      }
    } finally {
      globalThis.fetch = realFetch;
      await db.delete(integrationConnections).where(eq(integrationConnections.userId, ownerId!));
    }

    const limitedEmail = `rate-test-${randomUUID()}@example.test`;
    for (let i = 0; i < 5; i++) assert.equal((await post("/auth/login", { email: limitedEmail, password })).status, 401);
    assert.equal((await post("/auth/login", { email: limitedEmail, password })).status, 429, "Login attempts are rate limited");
    console.log("PASS: owner bootstrap, session cookie, private API, user isolation, logout, one-time reset, and login rate limit.");
  } finally {
    await db.delete(authUsers).where(eq(authUsers.email, email));
    if (secondId) await db.delete(authUsers).where(eq(authUsers.id, secondId));
    const testUserIds = [ownerId ?? "", secondId ?? ""];
    await db.delete(webhookDeliveries).where(inArray(webhookDeliveries.userId, testUserIds));
    await db.delete(domainEvents).where(inArray(domainEvents.userId, testUserIds));
    await db.delete(documentAttachments).where(inArray(documentAttachments.userId, testUserIds));
    await db.delete(agentChatMessages).where(inArray(agentChatMessages.userId, testUserIds));
    await db.delete(agentChats).where(inArray(agentChats.userId, testUserIds));
    await db.delete(opportunityActivities).where(inArray(opportunityActivities.userId, testUserIds));
    await db.delete(opportunityStageHistory).where(inArray(opportunityStageHistory.userId, testUserIds));
    await db.delete(workSettings).where(inArray(workSettings.userId, testUserIds));
    await db.delete(workRecords).where(inArray(workRecords.userId, testUserIds));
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
