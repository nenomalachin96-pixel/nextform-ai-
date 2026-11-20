import { exerciseOutlookSyncFeedback } from "./outlookSyncSmoke";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { accessSync, constants, readdirSync } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Route } from "playwright-core";
import { runAgentChatCrmSmoke } from "./agentChatCrmSmoke.js";
import { createAgentInBrowser } from "./agentBuilderSmoke.js";
import { blockRemoteFonts, runRouteSmoke } from "./routeSmoke.js";
import { runProposalRecoverySmoke } from "./proposalRecoverySmoke.js";
import { runAcquisitionStrategySmoke } from "./acquisitionStrategySmoke.js";
import { openClawStatusPreloaderSource, runOpenClawStatusSmoke } from "./openClawStatusSmoke.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const databaseName = "nextform_quick_actions_e2e_test";
const openClawBrowserMarkers = {
  agentInstructions: "OPENCLAW_BROWSER_AGENT_INSTRUCTIONS_MARKER",
  agentContext: "OPENCLAW_BROWSER_AGENT_CONTEXT_MARKER",
  clientContext: "OPENCLAW_BROWSER_CLIENT_CONTEXT_MARKER",
  opportunityTitle: "OPENCLAW_BROWSER_OPPORTUNITY_MARKER",
  opportunityNotes: "OPENCLAW_BROWSER_OPPORTUNITY_NOTES_MARKER",
  leadExcerpt: "OPENCLAW_BROWSER_AUTHORIZED_LEAD_EXCERPT_MARKER",
  activityTitle: "OPENCLAW_BROWSER_ACTIVITY_MARKER",
  activityDescription: "OPENCLAW_BROWSER_ACTIVITY_NOTES_MARKER",
  fullEmailBody: "OPENCLAW_BROWSER_FULL_EMAIL_MUST_NOT_LEAK",
  foreignClient: "OPENCLAW_BROWSER_FOREIGN_CLIENT_MUST_NOT_LEAK",
  foreignLead: "OPENCLAW_BROWSER_FOREIGN_LEAD_MUST_NOT_LEAK",
};
const base64Png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXHsAAAAASUVORK5CYII=";
const sensitiveEnvironmentKeys = [
  "OPENAI_API_KEY",
  "OPENCLAW_GATEWAY_LOCAL_MODE",
  "OPENCLAW_GATEWAY_URL",
  "OPENCLAW_GATEWAY_TOKEN",
  "META_APP_ID",
  "META_APP_SECRET",
  "META_REDIRECT_URI",
  "MS_CLIENT_ID",
  "MS_CLIENT_SECRET",
  "MS_REDIRECT_URI",
  "CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "VITE_CLERK_PUBLISHABLE_KEY",
  "SESSION_SECRET",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "DEFAULT_OBJECT_STORAGE_BUCKET_ID",
  "PRIVATE_OBJECT_DIR",
  "PRIVATE_OBJECT_SEARCH_PATHS",
  "PUBLIC_OBJECT_SEARCH_PATHS",
  "REPL_ID",
];

type RunningProcess = {
  child: ChildProcess;
  output: string;
  label: string;
};

function sanitizedEnvironment() {
  const env = { ...process.env };
  for (const key of sensitiveEnvironmentKeys) delete env[key];
  return env;
}

function runCommand(
  label: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  allowFailure = false,
): { status: number; output: string } {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if ((result.error || result.status !== 0) && !allowFailure) {
    const output = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
    const safeLines = output
      .split(/\r?\n/)
      .filter((line) => /error|failed|not found|permission|already exists/i.test(line))
      .slice(-4)
      .map(redactLogLine);
    if (process.env.E2E_DEBUG === "1") {
      const assertionLines = output
        .split(/\r?\n/)
        .filter((line) => /AssertionError|ERR_ASSERTION|Expected|actual:|expected:|operator:|at .*test\.ts/i.test(line))
        .slice(-12)
        .map(redactLogLine);
      safeLines.push(...assertionLines);
    }
    throw new Error(`${label} failed${safeLines.length ? `: ${safeLines.join(" | ")}` : ""}`);
  }
  return { status: result.status ?? 1, output: result.stdout ?? "" };
}

function redactLogLine(line: string) {
  return line
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[database-url]")
    .replace(/\b[\w.+-]+@example\.test\b/gi, "[test-email]")
    .replace(/(password|token|secret|cookie|authorization)(["'\s:=]+)[^\s,"'}]+/gi, "$1$2[redacted]")
    .replace(/\bsk-(?:proj-)?[a-zA-Z0-9_-]+\b/g, "[redacted]");
}

function findPostgresBinDir() {
  const configured = process.env.TEST_PG_BIN_DIR;
  const candidates: string[] = [];
  if (configured) candidates.push(configured);
  try {
    const bindir = spawnSync("pg_config", ["--bindir"], { encoding: "utf8" });
    if (bindir.status === 0 && bindir.stdout.trim()) candidates.push(bindir.stdout.trim());
  } catch {
    // Continue to the PATH and Nix store candidates.
  }
  try {
    const pathResult = spawnSync("sh", ["-lc", "dirname \"$(command -v initdb)\""], { encoding: "utf8" });
    if (pathResult.status === 0 && pathResult.stdout.trim() !== ".") candidates.push(pathResult.stdout.trim());
  } catch {
    // Continue to the Nix store candidates.
  }
  try {
    for (const entry of readdirSync("/nix/store")) {
      if (entry.includes("postgresql-")) candidates.push(path.join("/nix/store", entry, "bin"));
    }
  } catch {
    // Nix is optional for CI runners outside Replit.
  }
  for (const candidate of candidates) {
    try {
      accessSync(path.join(candidate, "initdb"), constants.X_OK);
      accessSync(path.join(candidate, "pg_ctl"), constants.X_OK);
      accessSync(path.join(candidate, "createdb"), constants.X_OK);
      return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error("PostgreSQL server tools are required (initdb, pg_ctl, createdb).");
}

async function findFreePort() {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function reservePort(allocated: Set<number>) {
  while (true) {
    const port = await findFreePort();
    if (!allocated.has(port)) {
      allocated.add(port);
      return port;
    }
  }
}

function startProcess(label: string, command: string, args: string[], env: NodeJS.ProcessEnv): RunningProcess {
  const child = spawn(command, args, {
    cwd: root,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const running: RunningProcess = { child, output: "", label };
  const capture = (chunk: Buffer) => {
    running.output = `${running.output}${chunk.toString("utf8")}`.slice(-40_000);
  };
  child.stdout?.on("data", capture);
  child.stderr?.on("data", capture);
  return running;
}

async function stopProcess(processInfo: RunningProcess | undefined) {
  if (!processInfo?.child.pid || processInfo.child.exitCode !== null) return;
  try {
    process.kill(-processInfo.child.pid, "SIGTERM");
  } catch {
    processInfo.child.kill("SIGTERM");
  }
  await Promise.race([
    new Promise<void>((resolve) => processInfo.child.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 4_000)),
  ]);
  if (processInfo.child.exitCode === null) {
    try {
      process.kill(-processInfo.child.pid, "SIGKILL");
    } catch {
      processInfo.child.kill("SIGKILL");
    }
  }
}

async function waitForHttp(url: string, processInfo: RunningProcess, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (processInfo.child.exitCode !== null) {
      throw new Error(`${processInfo.label} exited before becoming ready.`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) return;
    } catch {
      // The server may still be compiling or starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`${processInfo.label} did not become ready in time.`);
}

async function visible(locator: ReturnType<Page["getByTestId"]>) {
  await locator.waitFor({ state: "visible", timeout: 15_000 });
}

async function gotoAppPage(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
}

async function waitForSmokeSignal(signal: Promise<void>, description: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      signal,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`${description} was not reached within 15 seconds.`)), 15_000);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function documentFileInput(page: Page) {
  return page.getByTestId("dialog-document-upload").getByTestId("input-document-file");
}

async function waitForPathname(page: Page, pathname: string) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const current = new URL(page.url());
    if (current.pathname === pathname) return;
    await page.waitForTimeout(100);
  }
  const current = new URL(page.url());
  if (process.env.E2E_DEBUG === "1") {
    console.log(`DEBUG record destination: pathname=${current.pathname} hasOpen=${current.searchParams.has("open")}`);
  }
  throw new Error("Record action did not navigate to the expected section.");
}

async function waitForInputValue(
  locator: ReturnType<Page["getByTestId"]> | ReturnType<ReturnType<Page["getByRole"]>["locator"]>,
  expected: string,
) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await locator.inputValue().catch(() => "") === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Existing record did not load into the editor.");
}

async function closeQuickAction(page: Page) {
  const dialog = page.getByTestId("dialog-quick-action");
  for (let attempt = 0; attempt < 3 && await dialog.isVisible().catch(() => false); attempt += 1) {
    const topDialog = page.getByRole("dialog").last();
    const closeButton = topDialog.getByRole("button", { name: /Chiudi|Cerrar/ });
    const closeCount = await closeButton.count();
    if (closeCount) {
      try {
        await closeButton.click({ timeout: 2_000 });
      } catch {
        await page.keyboard.press("Escape");
      }
    } else {
      await page.keyboard.press("Escape");
    }
  }
  await dialog.waitFor({ state: "hidden", timeout: 10_000 });
}

async function openQuickAction(page: Page, action: "lead" | "opportunity" | "activity" | "document" | "prompt") {
  await page.getByTestId(`global-quick-action-${action}`).click();
  await visible(page.getByTestId("dialog-quick-action"));
  await visible(page.getByTestId(`quick-tab-${action}`));
  if (action === "document") {
    await visible(page.getByTestId("dialog-document-upload"));
    await visible(documentFileInput(page));
  }
}

async function assertQuickActionFitsViewport(page: Page, action: "lead" | "opportunity" | "activity" | "document" | "prompt") {
  await page.waitForTimeout(300);
  const viewport = page.viewportSize();
  const dialogs = page.getByRole("dialog");
  const count = await dialogs.count();
  assert.ok(count > 0 && viewport, `${action} dialog should have measurable mobile/desktop bounds`);
  for (let index = 0; index < count; index += 1) {
    const bounds = await dialogs.nth(index).boundingBox();
    assert.ok(bounds, `${action} dialog ${index + 1} should have visible bounds`);
    assert.ok(bounds.x >= 0 && bounds.y >= 0
      && bounds.x + bounds.width <= viewport.width
      && bounds.y + bounds.height <= viewport.height,
    `${action} dialog fits ${viewport.width}x${viewport.height}: ${JSON.stringify(bounds)}`);
  }
}

async function assertQuickActionInitialFocus(page: Page, action: "lead" | "opportunity" | "activity" | "document" | "prompt") {
  const testIds = {
    lead: "quick-lead-name",
    opportunity: "quick-opportunity-title",
    activity: "quick-activity-opportunity",
    document: "input-document-file",
    prompt: "quick-prompt-title",
  } as const;
  const field = page.getByTestId(testIds[action]);
  await visible(field);
  assert.equal(await field.evaluate((element) => element === element.ownerDocument.activeElement),
    true, `${action} quick action focuses its first field`);
}

async function testAuth(
  page: Page,
  webOrigin: string,
  mark: (step: string) => void,
): Promise<{ email: string; password: string }> {
  const email = `smoke-${randomUUID()}@example.test`;
  const password = `Smoke-${randomBytes(16).toString("hex")}!A2b`;

  mark("open owner setup");
  await page.goto(`${webOrigin}/setup`);
  mark("fill owner setup email");
  await page.getByLabel("Email").fill(email);
  mark("fill owner setup password");
  await page.getByLabel("Password", { exact: true }).fill(password);
  mark("fill owner setup password confirmation");
  await page.getByLabel("Conferma password").fill(password);
  mark("submit owner setup");
  await page.getByRole("button", { name: "Crea account", exact: true }).click();
  mark("wait for owner setup confirmation");
  await page.waitForURL("**/sign-in?setup=done", { timeout: 20_000 });

  mark("reject unauthenticated access to a private page and API");
  const privateApi = await page.request.get(`${webOrigin}/api/records`);
  assert.equal(privateApi.status(), 401, "private APIs reject browser requests without a session");
  await page.goto(`${webOrigin}/dashboard`);
  await page.waitForURL("**/sign-in", { timeout: 20_000 });

  mark("show invalid login errors in Italian and Spanish");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Wrong-password-123!");
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  const italianLoginError = page.getByRole("alert").filter({ hasText: "Email o password non corretti." });
  await visible(italianLoginError);
  await page.getByTestId("button-lang-es").click();
  await page.getByRole("button", { name: "Acceder", exact: true }).click();
  await visible(page.getByRole("alert").filter({ hasText: "Correo o contraseña incorrectos." }));
  await page.getByTestId("button-lang-it").click();
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await visible(italianLoginError);

  mark("submit browser login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  mark("wait for authenticated dashboard");
  await page.waitForURL("**/dashboard", { timeout: 20_000 });
  await visible(page.getByTestId("global-quick-create"));
  return { email, password };
}

async function exerciseOpenClawContextBrowser(
  page: Page,
  webOrigin: string,
  pgBinDir: string,
  databaseUrl: string,
  ownerEmail: string,
  mockTracePath: string,
  mark: (step: string) => void,
) {
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const suffix = randomUUID().replaceAll("-", "").slice(0, 14);
  const markers = openClawBrowserMarkers;

  const { client, agent } = await createAgentInBrowser(page, webOrigin, suffix, markers, mark);
  mark("seed linked opportunity, lead and activity fixtures");

  const opportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers,
    data: {
      kind: "opportunity",
      title: markers.opportunityTitle,
      clientId: client.id,
      contact: `Synthetic contact ${suffix}`,
      source: "manual",
      need: "Synthetic CRM context verification",
      interestedService: "Internal agent test",
      status: "new",
      estimatedValue: 1200,
      probability: 25,
      notes: markers.opportunityNotes,
      nextAction: "Review isolated test",
      nextActionDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    },
  });
  assert.equal(opportunityResponse.status(), 201, "create opportunity linked to the isolated client");
  const opportunity = await opportunityResponse.json() as { id: string };

  const leadResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers,
    data: {
      source: "manual",
      name: `Synthetic lead ${suffix}`,
      companyName: markers.opportunityTitle,
      email: `openclaw-${suffix}@example.test`,
      originalMessage: markers.fullEmailBody,
      clientId: client.id,
      opportunityId: opportunity.id,
    },
  });
  assert.equal(leadResponse.status(), 201, "create lead explicitly linked to the isolated opportunity/client");
  const leadBody = await leadResponse.json() as { lead: { id: string } };
  const leadId = leadBody.lead.id;
  const ownerId = isolatedPsql(pgBinDir, databaseUrl,
    `SELECT id FROM nextform_auth_users WHERE email = ${sqlText(ownerEmail)} LIMIT 1;`);
  assert.ok(ownerId, "the browser owner exists only in the disposable database");
  isolatedPsql(pgBinDir, databaseUrl,
    `UPDATE nextform_lead_inbox
      SET last_message = ${sqlText(markers.leadExcerpt)},
          original_message = ${sqlText(markers.fullEmailBody)}
      WHERE user_id = ${sqlText(ownerId)} AND id = ${sqlText(leadId)};`);

  const activityResponse = await page.request.post(
    `${webOrigin}/api/opportunities/${encodeURIComponent(opportunity.id)}/activities`,
    {
      headers,
      data: {
        type: "follow_up",
        title: markers.activityTitle,
        description: markers.activityDescription,
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        priority: "normal",
      },
    },
  );
  assert.equal(activityResponse.status(), 201, "create activity linked to the isolated opportunity");

  mark("seed foreign-account CRM references in temporary PostgreSQL");
  const foreignUserId = `openclaw-browser-foreign-${randomUUID()}`;
  const foreignClientId = `openclaw-browser-client-${randomUUID()}`;
  const foreignLeadId = `openclaw-browser-lead-${randomUUID()}`;
  const foreignEmail = `${foreignUserId}@example.test`;
  const foreignClientPayload = JSON.stringify({
    kind: "client",
    title: markers.foreignClient,
    content: markers.foreignClient,
    versions: [],
  });
  isolatedPsql(pgBinDir, databaseUrl, `BEGIN;
    INSERT INTO nextform_auth_users (id, email, password_hash, role)
      VALUES (${sqlText(foreignUserId)}, ${sqlText(foreignEmail)}, 'isolated-test-only', 'owner');
    INSERT INTO nextform_records (user_id, id, kind, payload)
      VALUES (${sqlText(foreignUserId)}, ${sqlText(foreignClientId)}, 'client', ${sqlText(foreignClientPayload)}::jsonb);
    INSERT INTO nextform_lead_inbox
      (user_id, id, source, received_at, name, original_message, last_source, last_message, last_message_at, status)
      VALUES (${sqlText(foreignUserId)}, ${sqlText(foreignLeadId)}, 'manual', now(),
        'Synthetic foreign lead', ${sqlText(markers.foreignLead)}, 'manual',
        ${sqlText(markers.foreignLead)}, now(), 'new');
    COMMIT;`);

  mark("open authenticated agent chat and select the mocked OpenClaw provider");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${webOrigin}/agents/${encodeURIComponent(agent.id)}/chat?opportunityId=${encodeURIComponent(opportunity.id)}`);
  await visible(page.getByTestId("panel-agent-chat"));
  await visible(page.getByTestId("text-chat-agent-title"));
  assert.equal(await page.getByTestId("text-chat-agent-title").innerText(), `OpenClaw context browser agent ${suffix}`);
  const providerSelector = page.getByTestId("select-agent-chat-provider");
  await providerSelector.selectOption("openclaw");
  await visible(page.getByText("Gateway raggiungibile. OpenAI non viene usato come fallback automatico.", { exact: true }));
  assert.equal(await page.getByTestId("input-agent-chat").isDisabled(), false,
    "a linked CRM opportunity no longer blocks OpenClaw chat");

  mark("send an authenticated browser message through the mock gateway");
  await page.getByTestId("input-agent-chat").fill("Riassumi brevemente il contesto CRM autorizzato.");
  const sendResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/agents/${agent.id}/chat/messages`
    && response.request().method() === "POST", { timeout: 20_000 });
  await page.getByTestId("button-send-agent-chat").click();
  const sent = await sendResponse;
  assert.equal(sent.status(), 200, "the authenticated browser chat reaches the OpenClaw mock");
  const sentBody = await sent.json() as { assistantMessage?: { content?: string; status?: string } };
  assert.deepEqual(
    [sentBody.assistantMessage?.content, sentBody.assistantMessage?.status],
    ["Mock OpenClaw context accepted.", "complete"],
  );
  await visible(page.getByText("Mock OpenClaw context accepted.", { exact: true }));

  const persistedThreadResponse = await page.request.get(`${webOrigin}/api/agents/${agent.id}/chat`);
  assert.equal(persistedThreadResponse.status(), 200);
  const persistedThread = await persistedThreadResponse.json() as {
    provider: string;
    messages: Array<{ role: string; content: string; status: string; opportunityId?: string | null; clientId?: string | null }>;
  };
  assert.equal(persistedThread.provider, "openclaw");
  assert.deepEqual(
    persistedThread.messages.map(({ role, content, status }) => [role, content, status]),
    [
      ["user", "Riassumi brevemente il contesto CRM autorizzato.", "complete"],
      ["assistant", "Mock OpenClaw context accepted.", "complete"],
    ],
    "the authenticated OpenClaw browser turn is persisted",
  );

  mark("verify persisted explicit permissions and absence of CRM writes");
  const agentListResponse = await page.request.get(`${webOrigin}/api/records?kind=agent`);
  assert.equal(agentListResponse.status(), 200);
  const savedAgent = (await agentListResponse.json() as Array<{ id: string; allowedActions?: string[] }>)
    .find((entry) => entry.id === agent.id);
  assert.deepEqual(savedAgent?.allowedActions, ["crm.opportunity.create"]);
  const opportunitiesBeforeForeignAttempts = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  const activitiesBeforeForeignAttempts = await page.request.get(`${webOrigin}/api/activities`);
  assert.equal(opportunitiesBeforeForeignAttempts.status(), 200);
  assert.equal(activitiesBeforeForeignAttempts.status(), 200);
  const opportunityCountBefore = (await opportunitiesBeforeForeignAttempts.json() as unknown[]).length;
  const activityCountBefore = (await activitiesBeforeForeignAttempts.json() as unknown[]).length;

  mark("reject foreign-account context before the mock provider is called");
  const traceBefore = await readFile(mockTracePath, "utf8");
  const chatsBeforeForeignAttempts = traceBefore.split(/\r?\n/).filter((line) => line === "chat").length;
  assert.equal(chatsBeforeForeignAttempts, 1, "the authenticated browser turn made exactly one provider chat request");
  assert.ok(traceBefore.split(/\r?\n/).includes("health"), "the browser verified mock Gateway health before sending");
  const foreignClientAttempt = await page.request.post(`${webOrigin}/api/agents/${agent.id}/chat/messages`, {
    headers,
    data: {
      content: "Do not reveal foreign context.",
      clientId: foreignClientId,
      opportunityId: opportunity.id,
    },
  });
  assert.equal(foreignClientAttempt.status(), 404, "the authenticated user cannot reference another account's client");
  assert.equal((await foreignClientAttempt.json() as { error?: string }).error, "NOT_FOUND");
  const foreignLeadAttempt = await page.request.post(`${webOrigin}/api/agents/${agent.id}/chat/messages`, {
    headers,
    data: {
      content: "Do not reveal foreign context.",
      leadId: foreignLeadId,
    },
  });
  assert.equal(foreignLeadAttempt.status(), 404, "the authenticated user cannot reference another account's lead");
  assert.equal((await foreignLeadAttempt.json() as { error?: string }).error, "NOT_FOUND");
  const traceAfter = await readFile(mockTracePath, "utf8");
  const chatsAfterForeignAttempts = traceAfter.split(/\r?\n/).filter((line) => line === "chat").length;
  assert.equal(chatsAfterForeignAttempts, chatsBeforeForeignAttempts,
    "foreign context attempts are rejected before the OpenClaw provider is called");

  const opportunitiesAfter = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  const activitiesAfter = await page.request.get(`${webOrigin}/api/activities`);
  assert.equal((await opportunitiesAfter.json() as unknown[]).length, opportunityCountBefore,
    "the chat does not create or modify CRM opportunities");
  assert.equal((await activitiesAfter.json() as unknown[]).length, activityCountBefore,
    "the chat does not create or modify CRM activities");

  await page.reload();
  await visible(page.getByTestId("panel-agent-chat"));
  await visible(page.getByText("Mock OpenClaw context accepted.", { exact: true }));
  console.log("PASS: authenticated browser OpenClaw chat sends only linked CRM context to the mock, preserves the action allowlist, persists the turn, and rejects foreign references before provider access.");
}

function openClawMockPreloaderSource() {
  const requiredMarkers = [
    openClawBrowserMarkers.agentInstructions,
    openClawBrowserMarkers.agentContext,
    openClawBrowserMarkers.clientContext,
    openClawBrowserMarkers.opportunityTitle,
    openClawBrowserMarkers.opportunityNotes,
    openClawBrowserMarkers.leadExcerpt,
    openClawBrowserMarkers.activityTitle,
    openClawBrowserMarkers.activityDescription,
  ];
  const forbiddenMarkers = [
    openClawBrowserMarkers.fullEmailBody,
    openClawBrowserMarkers.foreignClient,
    openClawBrowserMarkers.foreignLead,
  ];
  return [
    'import { appendFileSync } from "node:fs";',
    'const nativeFetch = globalThis.fetch.bind(globalThis);',
    'globalThis.fetch = async (input, init) => {',
    '  const rawUrl = input instanceof Request ? input.url : String(input);',
    '  const url = new URL(rawUrl);',
    '  if (url.origin !== "https://gateway.example.test") throw new Error("External network disabled in isolated OpenClaw browser test.");',
    '  const tracePath = process.env.NEXTFORM_OPENCLAW_MOCK_TRACE;',
    '  const trace = (value) => appendFileSync(tracePath, `${value}\\n`, { mode: 0o600 });',
    '  const token = process.env.OPENCLAW_GATEWAY_TOKEN;',
    '  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));',
    '  if (!token || headers.get("authorization") !== `Bearer ${token}`) { trace("auth_rejected"); return new Response("", { status: 401 }); }',
    '  if (url.pathname === "/health" && (!init?.method || init.method === "GET")) { trace("health"); return new Response("ok", { status: 200 }); }',
    '  if (url.pathname !== "/v1/chat/completions" || init?.method !== "POST") { trace("unexpected_path"); return new Response("", { status: 404 }); }',
    '  trace("chat");',
    '  let payload;',
    '  try { payload = JSON.parse(String(init.body ?? "{}")); } catch { return new Response(JSON.stringify({ error: { code: "invalid_request_error" } }), { status: 400 }); }',
    '  const system = Array.isArray(payload.messages) ? payload.messages.filter((message) => message.role === "system").map((message) => String(message.content)).join("\\n") : "";',
    `  const required = ${JSON.stringify(requiredMarkers)};`,
    `  const forbidden = ${JSON.stringify(forbiddenMarkers)};`,
    '  const permissionLine = system.match(/Permitted action proposals: ([^\\n]*)/)?.[1] ?? "";',
    '  const contextValid = payload.model === "openclaw/default" && payload.stream === false && required.every((marker) => system.includes(marker)) && forbidden.every((marker) => !system.includes(marker)) && permissionLine.startsWith("crm.opportunity.create.") && !system.includes("crm.activity.create");',
    '  if (!contextValid) return new Response(JSON.stringify({ error: { code: "invalid_request_error", message: "mock assertions failed" } }), { status: 500, headers: { "content-type": "application/json" } });',
    '  return new Response(JSON.stringify({ choices: [{ message: { content: "Mock OpenClaw context accepted." } }] }), { status: 200, headers: { "content-type": "application/json" } });',
    '};',
    'void nativeFetch;',
    "",
  ].join("\n");
}

async function verifyBrowserSessionEnd(
  page: Page,
  webOrigin: string,
  pgBinDir: string,
  databaseUrl: string,
  credentials: { email: string; password: string },
  mark: (step: string) => void,
) {
  mark("logout clears the browser session and protects private routes");
  const logoutResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/auth/logout"
    && response.request().method() === "POST", { timeout: 15_000 });
  await page.getByTestId("button-signout").click();
  assert.equal((await logoutResponse).status(), 204);
  await page.waitForURL("**/sign-in", { timeout: 20_000 });
  assert.equal((await page.context().cookies(webOrigin)).some((cookie) => cookie.name === "nextform_session"), false,
    "logout removes the browser session cookie");
  assert.equal((await page.request.get(`${webOrigin}/api/records`)).status(), 401,
    "private APIs reject the logged-out browser");
  await page.goto(`${webOrigin}/dashboard`);
  await page.waitForURL("**/sign-in", { timeout: 20_000 });

  mark("expired browser session returns to sign-in");
  await page.getByLabel("Email").fill(credentials.email);
  await page.getByLabel("Password", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await page.waitForURL("**/dashboard", { timeout: 20_000 });
  isolatedPsql(pgBinDir, databaseUrl,
    `UPDATE nextform_auth_sessions SET expires_at = now() - interval '1 second' WHERE user_id = (
      SELECT id FROM nextform_auth_users WHERE email = ${sqlText(credentials.email)} LIMIT 1
    );`);
  await page.reload();
  await page.waitForURL("**/sign-in", { timeout: 20_000 });
  assert.equal((await page.request.get(`${webOrigin}/api/records`)).status(), 401,
    "an expired browser session cannot access private APIs");
}

function sqlText(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function isolatedPsql(pgBinDir: string, databaseUrl: string, sql: string) {
  const result = spawnSync(path.join(pgBinDir, "psql"), [
    "--no-psqlrc", "--tuples-only", "--no-align", "--dbname", databaseUrl, "--command", sql,
  ], { cwd: root, env: sanitizedEnvironment(), encoding: "utf8", timeout: 20_000 });
  if (result.error || result.status !== 0) {
    throw new Error("The isolated database fixture could not be prepared.");
  }
  return result.stdout.trim();
}

async function exerciseBusinessScraperProvenance(
  page: Page,
  webOrigin: string,
  pgBinDir: string,
  databaseUrl: string,
  ownerEmail: string,
  mark: (step: string) => void,
) {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 16);
  const strategyId = randomUUID();
  const scanId = randomUUID();
  const targetId = randomUUID();
  const candidateId = randomUUID();
  const businessName = `E2E provenance ${suffix}`;
  const sourceUrl = `https://provenance-${suffix}.example/profile`;
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const strategyResponse = await page.request.post(`${webOrigin}/api/acquisition-strategies`, {
    headers,
    data: {
      id: strategyId,
      title: `E2E strategy ${suffix}`,
      currentStep: 2,
      status: "draft",
      projectId: null,
      data: {
        selectedProblems: [],
        customProblem: "",
        niches: [],
        simulator: { leadsPerMonth: 0, adBudget: 0, averageTicket: 0 },
        landingPage: {
          agencyName: "NEXTFORM AI",
          nicheId: null,
          language: "it",
          mode: "service",
          prompt: "",
          promptRecordId: null,
        },
        selectedOfferId: null,
      },
    },
  });
  assert.equal(strategyResponse.status(), 201, "create strategy fixture in the disposable account");

  mark("seed scraper scan and candidate fixtures in temporary database");
  const userId = isolatedPsql(pgBinDir, databaseUrl,
    `SELECT id FROM nextform_auth_users WHERE email = ${sqlText(ownerEmail)} LIMIT 1;`);
  assert.ok(userId, "temporary owner exists in temporary PostgreSQL");
  const now = new Date().toISOString();
  const siteSignals = JSON.stringify({
    pageTitle: businessName, metaDescription: null, hasH1: true, hasViewport: true,
    hasContactLink: true, language: "it", https: true,
  }).replace(/'/g, "''");
  const fixtureSql = `BEGIN;
    INSERT INTO nextform_business_scraper_scans
      (user_id, id, sector, niche, location, acquisition_strategy_id, provider, status, target_count, created_at, completed_at)
      VALUES (${sqlText(userId)}, ${sqlText(scanId)}, 'servizi professionali', 'studi', 'Milano', ${sqlText(strategyId)}, 'authorized_urls', 'completed', 1, ${sqlText(now)}, ${sqlText(now)});
    INSERT INTO nextform_business_scraper_targets
      (user_id, id, scan_id, source_url, source_provider, status, attempts, created_at, updated_at)
      VALUES (${sqlText(userId)}, ${sqlText(targetId)}, ${sqlText(scanId)}, ${sqlText(sourceUrl)}, 'authorized_url', 'completed', 1, ${sqlText(now)}, ${sqlText(now)});
    INSERT INTO nextform_business_scraper_candidates
      (user_id, id, scan_id, target_id, business_name, category, location, source_url, source_provider,
       website, site_signals, lead_score, score_reasons, status, collected_at, created_at)
      VALUES (${sqlText(userId)}, ${sqlText(candidateId)}, ${sqlText(scanId)}, ${sqlText(targetId)},
       ${sqlText(businessName)}, 'servizi', 'Milano', ${sqlText(sourceUrl)}, 'authorized_url',
       ${sqlText(`https://provenance-${suffix}.example`)}, '${siteSignals}'::jsonb, 64,
       '["public_site"]'::jsonb, 'review', ${sqlText(now)}, ${sqlText(now)});
    COMMIT;`;
  isolatedPsql(pgBinDir, databaseUrl, fixtureSql);

  mark("open strategy-linked scraper result and approve lead import");
  await page.goto(`${webOrigin}/business-scraper?strategyId=${encodeURIComponent(strategyId)}&scanId=${encodeURIComponent(scanId)}`);
  await visible(page.getByTestId("scraper-strategy-context"));
  await visible(page.getByRole("link", { name: `E2E strategy ${suffix}`, exact: true }));
  await visible(page.getByTestId(`button-business-scan-${scanId}`));
  await visible(page.getByTestId(`button-business-candidate-${candidateId}`));
  await page.getByTestId(`button-business-candidate-${candidateId}`).click();
  assert.equal(await page.getByTestId("input-business-import-name").inputValue(), businessName, "candidate name is prefilled");
  assert.equal(await page.getByTestId("input-business-import-company").inputValue(), businessName, "company is prefilled");
  await page.getByTestId("checkbox-confirm-business-import").check();
  await page.getByTestId("button-confirm-business-import").click();
  await page.waitForURL((url) => url.pathname === "/lead-inbox" && !!url.searchParams.get("open"), { timeout: 20_000 });
  const openedLeadId = new URL(page.url()).searchParams.get("open");
  assert.ok(openedLeadId, "import result leadId opens a specific Inbox record");
  await visible(page.getByTestId("panel-lead-detail"));
  assert.equal(await page.getByTestId("text-detail-lead-name").innerText(), businessName);
  assert.match(await page.getByTestId("panel-lead-detail").innerText(), /Da verificare|Por verificar/);
  mark("review independent post-import opportunity and follow-up proposals without writing");
  await visible(page.getByTestId("dialog-lead-approved-next-steps"));
  const proposalWrites: string[] = [];
  const countProposalWrites = (request: { method(): string; url(): string }) => {
    const url = new URL(request.url());
    if (request.method() === "POST" &&
      (/\/api\/lead-inbox\/[^/]+\/opportunity$/.test(url.pathname) ||
        /\/api\/opportunities\/[^/]+\/activities$/.test(url.pathname) ||
        url.pathname === "/api/integration-hub/outlook-calendar/events")) {
      proposalWrites.push(url.pathname);
    }
  };
  page.on("request", countProposalWrites);
  const opportunityTitleInput = page.getByTestId("input-approved-opportunity-title");
  const opportunityNeedInput = page.getByTestId("input-approved-opportunity-need");
  assert.equal(await opportunityTitleInput.inputValue(), businessName, "Known scraper company is prefilled");
  assert.equal(await opportunityNeedInput.inputValue(), "", "Scraper results do not invent a commercial need");
  assert.equal(await page.getByTestId("input-approved-opportunity-value").inputValue(), "", "Unknown value remains empty");
  assert.equal(await page.getByTestId("input-approved-opportunity-next-action").inputValue(), "");
  assert.equal(await page.getByTestId("input-approved-opportunity-next-date").inputValue(), "");
  assert.equal(await page.getByTestId("input-approved-activity-title").inputValue(), "");
  assert.equal(await page.getByTestId("input-approved-activity-date").inputValue(), "");
  await opportunityTitleInput.fill(`${businessName} · rivista`);
  await opportunityNeedInput.fill("Richiesta verificata dall'utente");
  await page.getByTestId("input-approved-opportunity-value").fill("1250");
  await page.getByTestId("input-approved-opportunity-next-action").fill("Contattare dopo revisione");
  await page.getByTestId("input-approved-opportunity-next-date").fill("2026-11-12");
  await page.getByTestId("input-approved-opportunity-notes").fill("Nota isolata di test");
  await page.getByTestId("input-approved-activity-title").fill("Follow-up da verificare");
  await page.getByTestId("input-approved-activity-date").fill("2026-11-13");
  await page.getByTestId("select-approved-activity-priority").click();
  await page.getByRole("option", { name: /Alta|High/ }).click();
  await page.getByTestId("input-approved-activity-notes").fill("Promemoria di prova");
  assert.equal(await page.getByTestId("select-approved-activity-priority").innerText(), "Alta");
  await page.getByTestId("button-reject-opportunity-proposal").click();
  await visible(page.getByTestId("activity-needs-opportunity"));
  await page.getByTestId("button-reject-activity-proposal").click();
  assert.equal(proposalWrites.length, 0, "Editing and rejecting either proposal does not write CRM or Calendar records");
  await page.keyboard.press("Escape");
  page.off("request", countProposalWrites);
  await page.getByTestId("lead-acquisition-provenance").locator("summary").click();
  await visible(page.getByRole("link", { name: /Apri ricerca|Abrir búsqueda/ }));
  await visible(page.getByRole("link", { name: /Apri strategia|Abrir estrategia/ }));

  mark("verify exact imported lead and provenance over authenticated API");
  const detailResponse = await page.request.get(`${webOrigin}/api/lead-inbox/${encodeURIComponent(openedLeadId)}`);
  assert.equal(detailResponse.status(), 200);
  const lead = await detailResponse.json() as {
    id: string; status: string; opportunityId: string | null;
    acquisitionProvenance?: Array<{ scanId: string; candidateId: string; strategyId: string | null; opportunityId: string | null }>;
  };
  assert.equal(lead.id, openedLeadId);
  assert.equal(lead.status, "to_verify");
  assert.deepEqual(lead.acquisitionProvenance, [{ scanId, candidateId, strategyId, opportunityId: null }]);

  mark("retry import and confirm the same lead is returned");
  const duplicateImport = await page.request.post(`${webOrigin}/api/business-scraper/candidates/${candidateId}/import`, {
    headers,
    data: { name: businessName, companyName: businessName, email: null, phone: null, location: "Milano", sector: "servizi", notes: null },
  });
  assert.equal(duplicateImport.status(), 200);
  const duplicateResult = await duplicateImport.json() as { leadId: string; duplicate: boolean };
  assert.equal(duplicateResult.leadId, openedLeadId);
  assert.equal(duplicateResult.duplicate, true);

  mark("create an opportunity only after the user clicks confirm");
  const matchingBefore = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  assert.equal(matchingBefore.status(), 200);
  const beforeRows = await matchingBefore.json() as Array<{ title: string }>;
  const opportunityTitle = `E2E linked ${businessName}`;
  assert.equal(beforeRows.some((record) => record.title === opportunityTitle), false);
  await page.getByTestId("button-create-linked-opportunity-header").click();
  await page.getByTestId("input-linked-opportunity-company").fill(opportunityTitle);
  await page.getByTestId("input-linked-opportunity-need").fill("Verified need from isolated scraper fixture");
  await page.getByTestId("input-linked-opportunity-next-action").fill("Review source and contact");
  await page.getByTestId("button-confirm-linked-opportunity").click();
  await page.waitForURL((url) => url.pathname === "/opportunities" && !!url.searchParams.get("open"), { timeout: 20_000 });
  const opportunityDetailUrl = page.url();
  const linkedOpportunityId = new URL(page.url()).searchParams.get("open");
  assert.ok(linkedOpportunityId);
  const linkedLeadResponse = await page.request.get(`${webOrigin}/api/lead-inbox/${encodeURIComponent(openedLeadId)}`);
  assert.equal(linkedLeadResponse.status(), 200);
  const linkedLead = await linkedLeadResponse.json() as typeof lead;
  assert.equal(linkedLead.opportunityId, linkedOpportunityId);
  assert.deepEqual(linkedLead.acquisitionProvenance, [{
    scanId, candidateId, strategyId, opportunityId: linkedOpportunityId,
  }], "confirmed opportunity is appended to the same provenance lineage");
  const opportunityProvenancePanel = page.getByTestId("opportunity-acquisition-provenance");
  await opportunityProvenancePanel.waitFor({ state: "visible", timeout: 15_000 });
  const selectLocale = async (locale: "it" | "es") => {
    const button = page.locator(`[data-testid="button-lang-${locale}"]:visible`).first();
    if (await button.getAttribute("aria-pressed") !== "true") {
      const saved = page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/settings"
        && response.request().method() === "PUT", { timeout: 15_000 });
      await button.click();
      assert.equal((await saved).status(), 200, `save ${locale} locale for provenance detail`);
    }
    await page.locator(`[data-testid="button-lang-${locale}"][aria-pressed="true"]:visible`)
      .first().waitFor({ state: "visible", timeout: 15_000 });
  };
  const openOpportunityListForLocale = async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webOrigin}/opportunities`);
    await page.getByTestId("text-user-email").waitFor({ state: "visible", timeout: 15_000 });
  };
  const reopenOpportunityDetail = async () => {
    await page.goto(opportunityDetailUrl);
    await opportunityProvenancePanel.waitFor({ state: "visible", timeout: 15_000 });
    await opportunityProvenancePanel.getByText(new RegExp(`E2E strategy ${suffix}`))
      .waitFor({ state: "visible", timeout: 15_000 });
  };
  await openOpportunityListForLocale();
  await selectLocale("it");
  await reopenOpportunityDetail();
  const italianProvenance = await opportunityProvenancePanel.innerText();
  assert.match(italianProvenance, /Provenienza/);
  assert.match(italianProvenance, /Strategia/);
  assert.match(italianProvenance, new RegExp(`E2E strategy ${suffix}`));
  assert.match(italianProvenance, /Scansione/);
  assert.match(italianProvenance, new RegExp(businessName));
  assert.match(italianProvenance, /Milano/);
  assert.equal(
    await opportunityProvenancePanel.getByRole("link", { name: "Apri fonte", exact: true }).getAttribute("href"),
    sourceUrl,
  );
  await openOpportunityListForLocale();
  await selectLocale("es");
  await reopenOpportunityDetail();
  const spanishProvenance = await opportunityProvenancePanel.innerText();
  assert.match(spanishProvenance, /Procedencia/);
  assert.match(spanishProvenance, /Estrategia/);
  assert.match(spanishProvenance, /Búsqueda/);
  assert.match(spanishProvenance, /Candidato/);
  assert.match(spanishProvenance, /Recopilado el/);
  assert.equal(
    await opportunityProvenancePanel.getByRole("link", { name: "Abrir fuente", exact: true }).getAttribute("href"),
    sourceUrl,
  );

  mark("manual opportunity without provenance shows bilingual empty origin state");
  const manualOpportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers,
    data: {
      kind: "opportunity",
      title: `E2E manual ${suffix}`,
      source: "manual",
      status: "new",
      nextAction: "Review manually",
      nextActionDate: new Date().toISOString().slice(0, 10),
    },
  });
  assert.equal(manualOpportunityResponse.status(), 201);
  const manualOpportunity = await manualOpportunityResponse.json() as { id: string };
  const manualOpportunityUrl = `${webOrigin}/opportunities?open=${encodeURIComponent(manualOpportunity.id)}`;
  await page.goto(manualOpportunityUrl);
  const manualProvenancePanel = page.getByTestId("opportunity-acquisition-provenance");
  await manualProvenancePanel.waitFor({ state: "visible", timeout: 15_000 });
  await manualProvenancePanel.getByTestId("opportunity-provenance-empty").waitFor({ state: "visible", timeout: 15_000 });
  assert.match(await manualProvenancePanel.innerText(), /Origen no registrada/);
  await openOpportunityListForLocale();
  await selectLocale("it");
  await page.goto(manualOpportunityUrl);
  await manualProvenancePanel.waitFor({ state: "visible", timeout: 15_000 });
  await manualProvenancePanel.getByTestId("opportunity-provenance-empty").waitFor({ state: "visible", timeout: 15_000 });
  assert.match(await manualProvenancePanel.innerText(), /Origine non registrata/);

  mark("fallback cleanly when a requested Inbox lead cannot be loaded");
  await page.goto(`${webOrigin}/lead-inbox?open=${randomUUID()}`);
  await page.waitForURL((url) => url.pathname === "/lead-inbox" && !url.searchParams.has("open"), { timeout: 20_000 });
  await visible(page.getByTestId("empty-lead-detail"));
}

async function assertDuplicateUiResponse(
  page: Page,
  webOrigin: string,
  kind: "opportunity" | "prompt",
  title: string,
  mark: (step: string) => void,
) {
  const nextDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const input = kind === "opportunity"
    ? {
        kind,
        title,
        contact: "E2E contact",
        source: "manual",
        status: "new",
        need: "Test-only qualification",
        nextAction: "Test-only follow-up",
        nextActionDate: nextDate,
      }
    : { kind, title, objective: "Test-only prompt", content: "" };

  mark(`warm ${kind} duplicate query before creating the competing record`);
  await openQuickAction(page, kind);
  const saveButton = page.getByTestId(kind === "opportunity" ? "quick-save-opportunity" : "quick-save-prompt");
  const readyDeadline = Date.now() + 15_000;
  while (!(await saveButton.isEnabled()) && Date.now() < readyDeadline) {
    await page.waitForTimeout(100);
  }
  assert.ok(await saveButton.isEnabled(), `${kind} duplicate query is ready`);
  await closeQuickAction(page);

  mark(`seed isolated ${kind} record`);
  const seedResponse = await page.request.post(`${webOrigin}/api/records`, {
    data: input,
    headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
  });
  assert.equal(seedResponse.status(), 201, "isolated fixture record should be created");
  const seedRecord = await seedResponse.json() as { id?: string };
  assert.ok(seedRecord.id, "fixture record has an id");

  mark(`submit ${kind} and receive server conflict`);
  await openQuickAction(page, kind);
  if (kind === "opportunity") {
    await page.getByTestId("quick-opportunity-title").fill(title);
    await page.getByTestId("quick-opportunity-need").fill("Test-only qualification");
    await page.getByTestId("quick-opportunity-next-action").fill("Test-only follow-up");
    await page.getByTestId("quick-opportunity-next-date").fill(nextDate);
    const duplicateResponsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/records"
      && response.request().method() === "POST"
      && (response.request().postData() ?? "").includes(title));
    await page.getByTestId("quick-save-opportunity").click();
    const duplicateResponse = await duplicateResponsePromise;
    assert.equal(duplicateResponse.status(), 409, "the server resolves the competing opportunity create as a duplicate");
    assert.equal(
      (await duplicateResponse.json() as { existingRecordId?: string }).existingRecordId,
      seedRecord.id,
    );
    const openExisting = page.getByTestId("quick-open-duplicate-opportunity");
    await visible(openExisting);
    await openExisting.click();
    await waitForPathname(page, "/opportunities");
    const editDialog = page.getByRole("dialog").last();
    await editDialog.waitFor({ state: "visible" });
    await waitForInputValue(editDialog.locator("input").first(), title);
    await editDialog.getByRole("button", { name: /Chiudi|Cerrar/ }).click();
    await editDialog.waitFor({ state: "hidden" });
  } else {
    await page.getByTestId("quick-prompt-title").fill(title);
    const duplicateResponsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/records"
      && response.request().method() === "POST"
      && (response.request().postData() ?? "").includes(title));
    await page.getByTestId("quick-save-prompt").click();
    const duplicateResponse = await duplicateResponsePromise;
    assert.equal(duplicateResponse.status(), 409, "the server resolves the competing prompt create as a duplicate");
    assert.equal(
      (await duplicateResponse.json() as { existingRecordId?: string }).existingRecordId,
      seedRecord.id,
    );
    const openExisting = page.getByTestId("quick-open-duplicate-prompt");
    await visible(openExisting);
    await openExisting.click();
    await waitForPathname(page, "/prompts");
    const promptTitle = page.getByTestId("input-title");
    await promptTitle.waitFor({ state: "visible" });
    await waitForInputValue(promptTitle, title);
  }
  return seedRecord.id;
}

async function assertActivityDedupEndpoint(page: Page, webOrigin: string, opportunityId: string, mark: (step: string) => void) {
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const dueDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const title = `E2E activity ${randomUUID()}`;
  const endpoint = `${webOrigin}/api/opportunities/${encodeURIComponent(opportunityId)}/activities`;
  const body = { type: "follow_up", title, description: "Isolated duplicate test", dueDate, priority: "normal" };

  mark("create activity and verify 409 on equivalent retry");
  const first = await page.request.post(endpoint, { data: body, headers });
  assert.equal(first.status(), 201, "the first authenticated activity creation should succeed");
  const created = await first.json() as { id?: string };
  assert.ok(created.id);
  const retry = await page.request.post(endpoint, {
    data: { ...body, title: ` ${title} ` },
    headers,
  });
  assert.equal(retry.status(), 409, "an equivalent retry should return HTTP 409");
  const duplicate = await retry.json() as { error?: string; existingRecordId?: string };
  assert.equal(duplicate.error, "DUPLICATE");
  assert.equal(duplicate.existingRecordId, created.id);

  mark("verify concurrent activity submissions are idempotent");
  const concurrentBody = { ...body, title: `E2E concurrent activity ${randomUUID()}` };
  const concurrent = await Promise.all([
    page.request.post(endpoint, { data: concurrentBody, headers }),
    page.request.post(endpoint, { data: concurrentBody, headers }),
  ]);
  const statuses = concurrent.map((response) => response.status()).sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], "only one of two concurrent submissions may create an activity");
  const responses = await Promise.all(concurrent.map(async (response) => ({
    status: response.status(),
    body: await response.json() as { id?: string; error?: string; existingRecordId?: string },
  })));
  const createdConcurrent = responses.find((response) => response.status === 201)?.body;
  const rejectedConcurrent = responses.find((response) => response.status === 409)?.body;
  assert.ok(createdConcurrent?.id);
  assert.equal(rejectedConcurrent?.error, "DUPLICATE");
  assert.equal(rejectedConcurrent?.existingRecordId, createdConcurrent.id);
}

async function exerciseLeadInboxOpportunityFlow(page: Page, webOrigin: string, mark: (step: string) => void) {
  const suffix = randomUUID();
  const duplicateCompany = `E2E inbox duplicate company ${suffix}`;
  const duplicateContact = `E2E inbox duplicate contact ${suffix}`;
  const duplicateEmail = `inbox-duplicate-${suffix}@example.test`;
  const successfulCompany = `E2E inbox linked company ${suffix}`;
  const successfulContact = `E2E inbox linked contact ${suffix}`;
  const successfulEmail = `inbox-linked-${suffix}@example.test`;
  const requestHeaders = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const nextActionDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

  const duplicateOpportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers: requestHeaders,
    data: {
      kind: "opportunity",
      title: duplicateCompany,
      contact: duplicateContact,
      status: "qualified",
      source: "manual",
      need: "Opportunity fixture for duplicate handling",
      nextAction: "Review duplicate",
      nextActionDate,
    },
  });
  assert.equal(duplicateOpportunityResponse.status(), 201);
  const duplicateOpportunity = await duplicateOpportunityResponse.json() as { id: string };

  const duplicateLeadResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers: requestHeaders,
    data: {
      source: "manual",
      name: duplicateContact,
      companyName: duplicateCompany,
      email: duplicateEmail,
      originalMessage: "Richiesta di test per la gestione dei duplicati.",
    },
  });
  assert.equal(duplicateLeadResponse.status(), 201);
  const duplicateLead = (await duplicateLeadResponse.json() as { lead: { id: string } }).lead;

  const linkedLeadResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers: requestHeaders,
    data: {
      source: "manual",
      name: successfulContact,
      companyName: successfulCompany,
      email: successfulEmail,
      originalMessage: "Test request to create only a linked opportunity.",
    },
  });
  assert.equal(linkedLeadResponse.status(), 201);
  const linkedLead = (await linkedLeadResponse.json() as { lead: { id: string } }).lead;

  mark("lead inbox card click opens its detail");
  await page.goto(`${webOrigin}/lead-inbox`);
  const duplicateLeadCard = page.getByTestId(`button-select-lead-${duplicateLead.id}`);
  await visible(duplicateLeadCard);
  await duplicateLeadCard.click();
  await visible(page.getByTestId("panel-lead-detail"));
  assert.equal(await page.getByTestId("text-detail-lead-name").innerText(), duplicateContact);
  await visible(page.getByTestId("button-create-linked-opportunity-header"));
  await visible(page.getByTestId("button-convert-lead"));

  mark("visible Apri lead button is keyboard accessible");
  const openLeadButton = page.getByTestId(`button-open-lead-${linkedLead.id}`);
  await visible(openLeadButton);
  assert.match(await openLeadButton.getAttribute("aria-label") ?? "", /Apri lead/i);
  assert.ok(await openLeadButton.getAttribute("title"));
  await openLeadButton.focus();
  await page.keyboard.press("Enter");
  await visible(page.getByTestId("panel-lead-detail"));
  assert.equal(await page.getByTestId("text-detail-lead-name").innerText(), successfulContact);

  mark("linked opportunity preview, duplicate 409, and open existing");
  await page.getByTestId(`button-select-lead-${duplicateLead.id}`).click();
  assert.equal(await page.getByTestId("text-detail-lead-name").innerText(), duplicateContact);
  await page.getByTestId("button-create-linked-opportunity-header").click();
  const duplicateDialog = page.getByTestId("dialog-create-linked-opportunity");
  await visible(duplicateDialog);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-company"), duplicateCompany);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-contact"), duplicateContact);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-need"), "Richiesta di test per la gestione dei duplicati.");
  const duplicateResultPromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/lead-inbox/${duplicateLead.id}/opportunity`
    && response.request().method() === "POST");
  await page.getByTestId("button-confirm-linked-opportunity").click();
  const duplicateResult = await duplicateResultPromise;
  assert.equal(duplicateResult.status(), 409);
  const duplicateBody = await duplicateResult.json() as { error?: string; existingRecordId?: string };
  assert.equal(duplicateBody.error, "DUPLICATE");
  assert.equal(duplicateBody.existingRecordId, duplicateOpportunity.id);
  await visible(page.getByTestId("button-open-duplicate-linked-opportunity"));
  await page.getByTestId("button-open-duplicate-linked-opportunity").click();
  await waitForPathname(page, "/opportunities");
  assert.equal(new URL(page.url()).searchParams.get("open"), duplicateOpportunity.id);

  mark("create linked opportunity from lead detail and return to result");
  await page.goto(`${webOrigin}/lead-inbox`);
  await visible(page.getByTestId(`button-open-lead-${linkedLead.id}`));
  await page.getByTestId(`button-open-lead-${linkedLead.id}`).click();
  await visible(page.getByTestId("panel-lead-detail"));
  await page.getByTestId("button-create-linked-opportunity-actions").click();
  const createDialog = page.getByTestId("dialog-create-linked-opportunity");
  await visible(createDialog);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-company"), successfulCompany);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-contact"), successfulContact);
  await waitForInputValue(page.getByTestId("input-linked-opportunity-need"), "Test request to create only a linked opportunity.");
  await page.getByTestId("details-linked-opportunity").click();
  await page.getByTestId("input-linked-opportunity-service").fill("Consulenza IA test");
  const createResultPromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/lead-inbox/${linkedLead.id}/opportunity`
    && response.request().method() === "POST");
  await page.getByTestId("button-confirm-linked-opportunity").click();
  const createResult = await createResultPromise;
  assert.equal(createResult.status(), 201);
  const result = await createResult.json() as {
    alreadyLinked: boolean;
    lead: { id: string; opportunityId?: string | null; clientId?: string | null };
    opportunity: { id: string; kind: string; clientId?: string | null; interestedService?: string };
  };
  assert.equal(result.alreadyLinked, false);
  assert.equal(result.lead.id, linkedLead.id);
  assert.equal(result.lead.opportunityId, result.opportunity.id);
  assert.equal(result.lead.clientId, null, "direct opportunity creation does not create a client");
  assert.equal(result.opportunity.kind, "opportunity");
  assert.ok(result.opportunity.clientId == null);
  assert.equal(result.opportunity.interestedService, "Consulenza IA test");
  await waitForPathname(page, "/opportunities");
  assert.equal(new URL(page.url()).searchParams.get("open"), result.opportunity.id);
  await exerciseOutlookInboxReview(page, webOrigin, mark, linkedLead.id);
  await exerciseMicrosoftOAuthEntryPoints(page, webOrigin, mark);
  await exerciseOutlookCalendarFlow(page, webOrigin, mark);
  console.log("PASS: lead card, explicit open action, linked-opportunity preview/confirmation, duplicate 409, and automatic navigation.");
}

async function exerciseOutlookInboxReview(
  page: Page,
  webOrigin: string,
  mark: (step: string) => void,
  existingLeadId: string,
) {
  const runId = randomUUID();
  const approvedLeadResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    data: {
      source: "email",
      name: `Outlook contact ${runId.slice(0, 8)}`,
      companyName: `Outlook company ${runId.slice(0, 8)}`,
      email: `outlook-${runId}@example.test`,
      originalMessage: "Richiesta di informazioni ricevuta via email.",
    },
  });
  assert.equal(approvedLeadResponse.status(), 201, "The isolated email lead fixture is created in the temporary workspace");
  const approvedLeadPayload = await approvedLeadResponse.json() as { lead: { id: string } };
  const approvedLeadId = approvedLeadPayload.lead.id;
  assert.ok(approvedLeadId && approvedLeadId !== existingLeadId);
  const receivedAt = "2026-11-01T09:30:00.000Z";
  const fixtureRun = {
    id: runId,
    ruleId: "email_request_to_lead",
    provider: "email",
    eventType: "email.received",
    status: "awaiting_confirmation",
    preview: {
      name: "Outlook UI fixture",
      email: "outlook-ui-fixture@example.test",
      subject: "Richiesta di contatto",
      message: "Vorrei informazioni sul servizio.",
    },
    attempts: 0,
    lastError: null,
    receivedAt,
    confirmedAt: null,
    resultRecordId: null,
    messageReference: "mock-message-reference-01",
  };
  let approvalCount = 0;
  let approvalBody: unknown;
  let leadWriteCount = 0;
  let switchedToSpanish = false;
  let spanishSettingsBody: Record<string, unknown> | null = null;
  const directLeadStatuses: number[] = [];
  const noteLeadWrite = (request: { method(): string; url(): string }) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/api/lead-inbox") leadWriteCount += 1;
  };
  const automationsHandler = async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = await response.json() as { runs?: unknown[] };
    await route.fulfill({ response, json: { ...body, runs: [fixtureRun] } });
  };
  const approvalHandler = async (route: Route) => {
    approvalCount += 1;
    approvalBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...fixtureRun,
        status: "confirmed",
        confirmedAt: new Date().toISOString(),
        resultRecordId: approvedLeadId,
      }),
    });
  };
  const noteDirectLeadResponse = (response: { url(): string; status(): number }) => {
    const url = new URL(response.url());
    if (url.pathname === `/api/lead-inbox/${approvedLeadId}`) directLeadStatuses.push(response.status());
  };
  const automationUrl = (url: URL) => url.pathname === "/api/integration-automations";
  const approvalUrl = (url: URL) => url.pathname === `/api/integration-automations/runs/${runId}/confirm`;
  const calendarHubUrl = (url: URL) => url.pathname === "/api/integration-hub";
  const calendarHubHandler = async (route: Route) => {
    const response = await route.fetch();
    const body = await response.json() as { providers?: Array<Record<string, unknown> & { id?: string; grantedScopes?: string[] }> };
    const providers = (body.providers ?? []).map((provider) => provider.id === "outlook_calendar"
      ? { ...provider, status: "connected", grantedScopes: [...new Set([...(provider.grantedScopes ?? []), "Calendars.ReadWrite"])] }
      : provider);
    await route.fulfill({ response, json: { ...body, providers } });
  };
  const activityUrl = (url: URL) => /^\/api\/opportunities\/[^/]+\/activities$/.test(url.pathname);
  let activityRequests = 0;
  let firstActivityId = "";
  const activityRequestBodies: unknown[] = [];
  const activityRetryHandler = async (route: Route) => {
    const requestBody = route.request().postDataJSON();
    activityRequestBodies.push(requestBody);
    const response = await route.fetch();
    activityRequests += 1;
    if (activityRequests === 1) {
      const payload = await response.json() as { id: string };
      firstActivityId = payload.id;
      await route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "TEMPORARY_FAILURE" }) });
      return;
    }
    await route.fulfill({ response });
  };
  let calendarEventCreateCount = 0;
  const countCalendarEventCreate = (request: { method(): string; url(): string }) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/integration-hub/outlook-calendar/events") {
      calendarEventCreateCount += 1;
    }
  };
  page.on("request", noteLeadWrite);
  page.on("request", countCalendarEventCreate);
  page.on("response", noteDirectLeadResponse);
  await page.route(automationUrl, automationsHandler);
  await page.route(approvalUrl, approvalHandler);
  await page.route(calendarHubUrl, calendarHubHandler);
  try {
    mark("Outlook inbox shows disconnected state without syncing");
    await page.goto(`${webOrigin}/lead-inbox`);
    await visible(page.getByTestId("outlook-inbox-review"));
    await visible(page.getByTestId("button-connect-outlook-inbox"));
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").count(), 0, "Disconnected Outlook cannot start a sync");
    await visible(page.getByTestId(`checkbox-outlook-candidate-${runId}`));
    const approveButton = page.getByTestId(`button-approve-outlook-${runId}`);
    assert.equal(await approveButton.isDisabled(), true, "Approval requires explicit candidate selection");
    assert.equal(approvalCount, 0);
    assert.equal(leadWriteCount, 0, "Previewing an Outlook message does not write a lead");

    mark("Outlook preview and approval UI translate in Spanish");
    const spanishSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    const savedSpanish = await spanishSave;
    spanishSettingsBody = savedSpanish.request().postDataJSON() as Record<string, unknown>;
    switchedToSpanish = true;
    await visible(page.getByText("Solicitudes de correo de Outlook"));
    await visible(page.getByTestId("button-connect-outlook-inbox"));
    assert.equal(await page.getByTestId(`button-approve-outlook-${runId}`).innerText(), "Aprobar y crear lead");
    await page.getByTestId(`checkbox-outlook-candidate-${runId}`).check();
    assert.equal(approvalCount, 0, "Selecting a preview still performs no write");
    assert.equal(leadWriteCount, 0);

    mark("Outlook UI sends approval only after the user confirms");
    const approvalResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/integration-automations/runs/${runId}/confirm`
      && response.request().method() === "POST");
    await page.getByTestId(`button-approve-outlook-${runId}`).click();
    const confirmed = await approvalResponse;
    assert.equal(confirmed.status(), 200);
    assert.equal(approvalCount, 1);
    assert.deepEqual(approvalBody, { confirmed: true });
    assert.equal(leadWriteCount, 0, "UI delegates creation to the authenticated confirmation endpoint only");
    await page.waitForURL((url) => url.pathname === "/lead-inbox" && url.searchParams.get("open") === approvedLeadId, { timeout: 15_000 });
    try {
      await visible(page.getByTestId("panel-lead-detail"));
    } catch {
      const loading = await page.getByTestId("loading-direct-lead").count();
      const empty = await page.getByTestId("empty-lead-detail").count();
      throw new Error(`Outlook confirmation navigated to the lead id but detail did not load (direct API status: ${directLeadStatuses.join(",") || "none"}, loading:${loading}, empty:${empty}).`);
    }
    const nextSteps = page.getByTestId("dialog-lead-approved-next-steps");
    await visible(nextSteps);
    assert.match(await nextSteps.innerText(), /Lead aprobado/);
    assert.equal(await page.getByTestId("input-approved-opportunity-title").inputValue(), `Outlook company ${runId.slice(0, 8)}`);
    assert.equal(await page.getByTestId("input-approved-opportunity-need").inputValue(), "",
      "The email body is not treated as a verified opportunity need");
    assert.equal(await page.getByTestId("input-approved-opportunity-value").inputValue(), "",
      "Unknown estimated value is not invented");
    assert.equal(await page.getByTestId("input-approved-opportunity-next-action").inputValue(), "");
    assert.equal(await page.getByTestId("input-approved-opportunity-next-date").inputValue(), "");
    assert.equal(await page.getByTestId("input-approved-activity-title").inputValue(), "");
    assert.equal(await page.getByTestId("input-approved-activity-date").inputValue(), "");
    await page.getByTestId("input-approved-opportunity-title").fill(`Revised ${runId.slice(0, 8)}`);
    await page.getByTestId("input-approved-opportunity-need").fill("Need confirmed by the user");
    await page.getByTestId("input-approved-opportunity-next-action").fill("Call requested contact");
    await page.getByTestId("input-approved-opportunity-next-date").fill("2026-11-12");
    await page.getByTestId("input-approved-opportunity-notes").fill("Reviewed in isolated test");
    const opportunityResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/lead-inbox/${approvedLeadId}/opportunity`
      && response.request().method() === "POST", { timeout: 15_000 });
    await page.getByTestId("button-accept-opportunity-proposal").click();
    const opportunitySave = await opportunityResponse;
    assert.ok(opportunitySave.status() === 200 || opportunitySave.status() === 201);
    const opportunityPayload = await opportunitySave.json() as { opportunity: { id: string; estimatedValue?: number | null } };
    assert.ok(opportunityPayload.opportunity.estimatedValue == null,
      "An unknown estimated value remains unset after saving the proposal");
    const opportunityId = opportunityPayload.opportunity.id;
    await visible(page.getByTestId("badge-opportunity-proposal-saved"));

    await page.getByTestId("input-approved-activity-title").fill("Follow-up approved email lead");
    await page.getByTestId("input-approved-activity-date").fill("2026-11-13");
    await page.getByTestId("select-approved-activity-priority").click();
    await page.getByRole("option", { name: /Alta|High/ }).click();
    await page.getByTestId("input-approved-activity-notes").fill("Retry keeps the same proposal key");
    await page.route(activityUrl, activityRetryHandler);
    const firstActivityResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/opportunities/${opportunityId}/activities`
      && response.request().method() === "POST", { timeout: 15_000 });
    await page.getByTestId("button-accept-activity-proposal").click();
    const firstActivityResult = await firstActivityResponse;
    assert.equal(firstActivityResult.status(), 502, "Simulate a lost acknowledgement after the isolated save");
    assert.equal(await page.getByTestId("input-approved-activity-title").inputValue(), "Follow-up approved email lead",
      "A failed response keeps the proposal editable");
    assert.equal(await page.getByTestId("input-approved-activity-date").inputValue(), "2026-11-13");
    const retryActivityResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/opportunities/${opportunityId}/activities`
      && response.request().method() === "POST", { timeout: 15_000 });
    await page.getByTestId("button-accept-activity-proposal").click();
    const retryActivityResult = await retryActivityResponse;
    assert.equal(retryActivityResult.status(), 200, "Retry returns the idempotent existing activity");
    const retryActivityPayload = await retryActivityResult.json() as { id: string };
    assert.equal(retryActivityPayload.id, firstActivityId);
    assert.equal(activityRequests, 2);
    assert.equal(
      (activityRequestBodies[0] as { idempotencyKey: string }).idempotencyKey,
      (activityRequestBodies[1] as { idempotencyKey: string }).idempotencyKey,
    );
    const activitiesResponse = await page.request.get(`${webOrigin}/api/activities?opportunityId=${encodeURIComponent(opportunityId)}`);
    assert.equal(activitiesResponse.status(), 200);
    const savedActivities = await activitiesResponse.json() as Array<{ id: string; title: string }>;
    assert.equal(savedActivities.filter((item) => item.title === "Follow-up approved email lead").length, 1,
      "Retry cannot duplicate an activity");
    await visible(page.getByTestId("button-offer-outlook-event"));
    assert.equal(calendarEventCreateCount, 0, "Saving the activity does not create a Calendar event");
    await page.getByTestId("button-offer-outlook-event").click();
    const calendarDialog = page.getByTestId("dialog-outlook-calendar-event");
    await visible(calendarDialog);
    assert.equal(await calendarDialog.locator("input").first().inputValue(), "Follow-up approved email lead");
    assert.equal(await calendarDialog.locator('input[type="datetime-local"]').nth(0).inputValue(), "");
    assert.equal(await calendarDialog.locator('input[type="datetime-local"]').nth(1).inputValue(), "");
    assert.equal(await page.getByTestId("button-preview-outlook-event").isDisabled(), true,
      "Calendar creation needs a separate date/time and confirmation");
    assert.equal(calendarEventCreateCount, 0);
    await page.keyboard.press("Escape");
    await visible(nextSteps);
    await page.unroute(activityUrl, activityRetryHandler);
    console.log("PASS: disconnected Outlook state, bilingual preview, explicit-only confirmation, and exact lead navigation.");
  } finally {
    page.off("request", countCalendarEventCreate);
    await page.unroute(activityUrl, activityRetryHandler).catch(() => {});
    await page.unroute(calendarHubUrl, calendarHubHandler).catch(() => {});
    await page.unroute(approvalUrl, approvalHandler).catch(() => {});
    await page.unroute(automationUrl, automationsHandler).catch(() => {});
    if (switchedToSpanish && spanishSettingsBody) {
      const localeField = Object.entries(spanishSettingsBody).find(([, value]) =>
        typeof value === "string" && /^es(?:[-_].*)?$/i.test(value));
      assert.ok(localeField, "The UI's Spanish settings request includes a language field");
      const [field, value] = localeField!;
      const italianValue = typeof value === "string" && /[-_]/.test(value) ? "it-IT" : "it";
      const restored = await page.request.put(`${webOrigin}/api/settings`, {
        data: { ...spanishSettingsBody, [field]: italianValue },
      });
      assert.ok(restored.ok(), `Restore Italian UI preference failed with HTTP ${restored.status()}`);
      await page.reload();
    }
    page.off("request", noteLeadWrite);
    page.off("response", noteDirectLeadResponse);
    await page.unroute(automationUrl, automationsHandler);
    await page.unroute(approvalUrl, approvalHandler);
  }
}

async function exerciseMicrosoftOAuthEntryPoints(page: Page, webOrigin: string, mark: (step: string) => void) {
  type ConnectionMode = "configured" | "missing" | "connected";
  type StartMode = "success" | "missing" | "provider_error" | "redirect_mismatch";
  let connectionMode: ConnectionMode = "configured";
  let startMode: StartMode = "success";
  let startCount = 0;
  const authorizeRequestPaths: string[] = [];
  let calendarReconnectRequired = false;
  let switchedToSpanish = false;
  const requiredSecrets = ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "MS_REDIRECT_URI"];
  const hubUrl = (url: URL) => url.pathname === "/api/integration-hub";
  const startUrl = (url: URL) => /^\/api\/integration-hub\/(email|outlook_calendar)\/oauth\/authorize$/.test(url.pathname);
  const hubHandler = async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    const emailProvider = {
      id: "email",
      status: connectionMode === "missing" ? "not_configured" : "not_connected",
      authMethod: "oauth",
      scopes: ["Mail.Read", "User.Read"],
      grantedScopes: connectionMode === "connected" ? ["Mail.Read", "User.Read"] : [],
      lastSync: null,
      lastError: null,
      revocable: false,
      requiredSecrets: connectionMode === "missing" ? requiredSecrets : [],
      callbackUri: "/api/integration-hub/oauth/callback",
      features: ["inbound_email_read", "manual_lead_preview"],
      limitations: ["no_automatic_sends"],
      accountName: connectionMode === "connected" ? "Microsoft test fixture" : null,
    };
    if (connectionMode === "connected") emailProvider.status = "connected";
    const calendarProvider = {
      ...emailProvider,
      id: "outlook_calendar",
      status: calendarReconnectRequired ? "reconnect_required" : connectionMode === "connected" ? "connected" : "not_connected",
      revocable: calendarReconnectRequired || connectionMode === "connected",
      scopes: ["Calendars.ReadWrite"],
      grantedScopes: connectionMode === "connected" ? ["Calendars.ReadWrite"] : [],
      features: ["calendar_events_read", "calendar_event_create_manual_confirmation"],
      limitations: ["manual_event_preview", "write_permission_verified_by_oauth_scope"],
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ providers: [emailProvider, calendarProvider] }),
    });
  };
  const startHandler = async (route: Route) => {
    startCount += 1;
    const authorizeRequest = new URL(route.request().url());
    authorizeRequestPaths.push(authorizeRequest.pathname);
    assert.equal(route.request().method(), "GET", "OAuth begins with an ordinary navigation request");
    const providerId = authorizeRequest.pathname.split("/")[3] as "email" | "outlook_calendar";
    if (startMode === "missing") {
      await route.fulfill({
        status: 303,
        headers: { location: `${webOrigin}/connections?integration=${providerId}&status=error&reason=INTEGRATION_NOT_CONFIGURED` },
      });
      return;
    }
    if (startMode === "provider_error" || startMode === "redirect_mismatch") {
      const reason = startMode === "redirect_mismatch" ? "MICROSOFT_REDIRECT_URI_MISMATCH" : "MICROSOFT_OAUTH_PROVIDER_ERROR";
      await route.fulfill({
        status: 303,
        headers: { location: `${webOrigin}/connections?integration=${providerId}&status=error&reason=${reason}` },
      });
      return;
    }
    const authorization = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    authorization.searchParams.set("client_id", "browser-test-client");
    authorization.searchParams.set("redirect_uri", `${webOrigin}/api/integration-hub/oauth/callback`);
    authorization.searchParams.set("response_type", "code");
    authorization.searchParams.set("scope", providerId === "email"
      ? "openid profile email offline_access User.Read Mail.Read"
      : "openid profile email offline_access User.Read Calendars.ReadWrite");
    authorization.searchParams.set("state", `browser-test-state-${startCount}.${providerId}`);
    await route.fulfill({
      status: 302,
      headers: { location: authorization.toString() },
    });
  };
  const mockAuthorizationPage = (route: Route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: "<!doctype html><title>Microsoft OAuth fixture</title><p>Mock authorization only</p>",
  });
  const browserContext = page.context();
  const openedAuthPages: Page[] = [];
  const openMicrosoftAuthorizationTab = async (
    openerPage: Page,
    connectLink: ReturnType<Page["getByTestId"]>,
  ) => {
    const [authPage] = await Promise.all([
      openerPage.waitForEvent("popup", { timeout: 15_000 }),
      connectLink.click({ timeout: 15_000 }),
    ]);
    openedAuthPages.push(authPage);
    return authPage;
  };

  await browserContext.route(hubUrl, hubHandler);
  await browserContext.route(startUrl, startHandler);
  await browserContext.route("https://login.microsoftonline.com/**", mockAuthorizationPage);
  try {
    mark("Connections Email opens Microsoft OAuth in a new tab");
    await gotoAppPage(page, `${webOrigin}/connections`);
    await page.getByTestId("panel-integration-hub").locator("summary").first().click();
    const connectFromHub = page.getByTestId("button-connect-email");
    await visible(connectFromHub);
    assert.equal(await connectFromHub.getAttribute("target"), "_blank");
    const hubAuthPage = await openMicrosoftAuthorizationTab(page, connectFromHub);
    await hubAuthPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    const hubAuthorization = new URL(hubAuthPage.url());
    assert.equal(hubAuthorization.searchParams.get("redirect_uri"), `${webOrigin}/api/integration-hub/oauth/callback`);
    assert.ok(hubAuthorization.searchParams.get("scope")?.split(" ").includes("Mail.Read"));
    assert.equal(hubAuthorization.searchParams.get("scope")?.split(" ").includes("Calendars.ReadWrite"), false,
      "Outlook inbox OAuth asks for mailbox read access without unrelated Calendar write access");
    assert.equal(hubAuthorization.searchParams.get("scope")?.includes("Mail.Send"), false);
    assert.match(hubAuthorization.searchParams.get("state") ?? "", /\.email$/);
    await visible(page.getByTestId("oauth-new-tab-notice-email"));
    assert.equal(new URL(page.url()).pathname, "/connections", "the Preview page stays open while OAuth uses a separate tab");
    await hubAuthPage.close();
    assert.equal(startCount, 1);

    mark("Inbox Conectar Outlook starts OAuth in a new top-level tab");
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
    const connectFromInbox = page.getByTestId("button-connect-outlook-inbox");
    await visible(connectFromInbox);
    assert.equal(await connectFromInbox.getAttribute("target"), "_blank");
    const inboxAuthPage = await openMicrosoftAuthorizationTab(page, connectFromInbox);
    await inboxAuthPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    const inboxAuthorization = new URL(inboxAuthPage.url());
    assert.equal(inboxAuthorization.searchParams.get("redirect_uri"), `${webOrigin}/api/integration-hub/oauth/callback`);
    assert.match(inboxAuthorization.searchParams.get("state") ?? "", /\.email$/);
    await visible(page.getByTestId("outlook-oauth-new-tab-notice"));
    await inboxAuthPage.close();
    assert.equal(startCount, 2);

    mark("Outlook provider failure is visible and retryable");
    startMode = "provider_error";
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
    const providerErrorPage = await openMicrosoftAuthorizationTab(page, page.getByTestId("button-connect-outlook-inbox"));
    await providerErrorPage.waitForURL((url) => url.pathname === "/connections" && url.searchParams.get("reason") === "MICROSOFT_OAUTH_PROVIDER_ERROR");
    await visible(providerErrorPage.getByTestId("microsoft-oauth-return-notice"));
    await providerErrorPage.locator("#panel-integration-hub[open]").waitFor({ state: "visible", timeout: 15_000 });
    await visible(providerErrorPage.getByTestId("button-connect-email"));
    startMode = "success";
    const retryPage = await openMicrosoftAuthorizationTab(providerErrorPage, providerErrorPage.getByTestId("button-connect-email"));
    await retryPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    assert.ok(new URL(retryPage.url()).searchParams.get("scope")?.split(" ").includes("Mail.Read"));
    await retryPage.close();
    await providerErrorPage.close();

    mark("missing OAuth setup returns to Connections instead of a failed external frame");
    startMode = "missing";
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
    const missingSetupPage = await openMicrosoftAuthorizationTab(page, page.getByTestId("button-connect-outlook-inbox"));
    await missingSetupPage.waitForURL((url) => url.pathname === "/connections" && url.searchParams.get("reason") === "INTEGRATION_NOT_CONFIGURED");
    await visible(missingSetupPage.getByTestId("microsoft-oauth-return-notice"));
    await missingSetupPage.close();
    startMode = "success";

    mark("wrong Microsoft redirect URI returns a bilingual actionable error");
    startMode = "redirect_mismatch";
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
    const mismatchPage = await openMicrosoftAuthorizationTab(page, page.getByTestId("button-connect-outlook-inbox"));
    await mismatchPage.waitForURL((url) => url.pathname === "/connections" && url.searchParams.get("reason") === "MICROSOFT_REDIRECT_URI_MISMATCH");
    await visible(mismatchPage.getByTestId("microsoft-oauth-return-setup"));
    assert.ok((await mismatchPage.getByTestId("microsoft-oauth-return-setup").innerText()).includes("MS_REDIRECT_URI"));
    await mismatchPage.close();
    startMode = "success";

    mark("connected OAuth return resolves to root Connections and shows the saved Email state");
    connectionMode = "connected";
    await gotoAppPage(page, `${webOrigin}/connections?integration=email&status=connected`);
    const connectedNotice = page.getByTestId("microsoft-oauth-return-notice");
    await visible(connectedNotice);
    assert.match(await connectedNotice.innerText(), /Email Outlook autorizzata/i);
    await visible(page.getByTestId("integration-email"));
    assert.match(await page.getByTestId("summary-hub-status").innerText(), /2\/2/);
    assert.match(await page.getByTestId("integration-email").innerText(), /Microsoft test fixture/);
    await page.waitForURL((url) => url.pathname === "/connections" && !url.searchParams.has("integration"));
    connectionMode = "configured";

    mark("Microsoft consent cancellation is explained and the connection can be retried");
    await gotoAppPage(page, `${webOrigin}/connections?integration=email&status=cancelled`);
    await visible(page.getByTestId("microsoft-oauth-return-notice"));
    assert.match(await page.getByTestId("microsoft-oauth-return-notice").innerText(), /annullata/i);
    await visible(page.getByTestId("button-connect-email"));

    mark("Calendar consent callback returns to the Calendar card with distinct status");
    connectionMode = "connected";
    await gotoAppPage(page, `${webOrigin}/connections?integration=outlook_calendar&status=connected`);
    await visible(page.getByTestId("microsoft-oauth-return-notice"));
    assert.match(await page.getByTestId("microsoft-oauth-return-notice").innerText(), /Outlook Calendar autorizzato/i);
    const calendarCard = page.getByTestId("integration-outlook_calendar");
    await visible(calendarCard);
    await calendarCard.locator("details summary").first().click();
    assert.match(await calendarCard.innerText(), /Calendars.ReadWrite/);
    await page.waitForURL((url) => url.pathname === "/connections" && !url.searchParams.has("integration"));

    mark("Calendar permission failure is actionable in Spanish and can be retried");
    connectionMode = "configured";
    calendarReconnectRequired = true;
    await gotoAppPage(page, `${webOrigin}/connections?integration=outlook_calendar&status=error&reason=OUTLOOK_CALENDAR_PERMISSION_REQUIRED`);
    const calendarErrorNotice = page.getByTestId("microsoft-oauth-return-notice");
    await visible(calendarErrorNotice);
    assert.match(await calendarErrorNotice.innerText(), /Calendars.ReadWrite/);
    const spanishSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await spanishSave;
    switchedToSpanish = true;
    assert.match(await calendarErrorNotice.innerText(), /Microsoft no concedió o verificó Calendars\.ReadWrite/i);
    const retryCalendar = page.getByTestId("button-connect-outlook_calendar");
    await visible(retryCalendar);
    assert.match(await retryCalendar.innerText(), /Reconectar/);
    const spanishCalendarAuthPage = await openMicrosoftAuthorizationTab(page, retryCalendar);
    await spanishCalendarAuthPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    assert.ok(new URL(spanishCalendarAuthPage.url()).searchParams.get("scope")?.split(" ").includes("Calendars.ReadWrite"));
    const spanishPopupNotice = page.getByTestId("oauth-new-tab-notice-outlook_calendar");
    await visible(spanishPopupNotice);
    assert.match(await spanishPopupNotice.innerText(), /permite abrir pestañas/i);
    await spanishCalendarAuthPage.close();
    const italianSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await italianSave;
    switchedToSpanish = false;
    calendarReconnectRequired = false;

    mark("sandbox without popup permission reports guidance without a false timeout error");
    connectionMode = "configured";
    await gotoAppPage(page, `${webOrigin}/connections`);
    await page.setContent(`<main><iframe title="Blocked Preview" sandbox="allow-scripts allow-same-origin allow-forms" style="display:block;width:1200px;height:900px;border:0" src="${webOrigin}/connections"></iframe></main>`);
    const blockedFrame = page.frameLocator('iframe[title="Blocked Preview"]');
    await visible(blockedFrame.getByTestId("panel-integration-hub"));
    await blockedFrame.getByTestId("panel-integration-hub").locator("summary").first().click();
    const blockedCalendarLink = blockedFrame.getByTestId("button-connect-outlook_calendar");
    await visible(blockedCalendarLink);
    assert.equal(await blockedCalendarLink.getAttribute("target"), "_blank");
    const startsBeforeBlockedClick = startCount;
    const blockedPopupPromise = page.waitForEvent("popup", { timeout: 1_200 }).catch(() => null);
    await blockedCalendarLink.click();
    assert.equal(await blockedPopupPromise, null, "a sandbox without allow-popups blocks the new tab");
    await visible(blockedFrame.getByTestId("oauth-new-tab-notice-outlook_calendar"));
    await page.waitForTimeout(1_200);
    assert.equal(startCount, startsBeforeBlockedClick, "blocked popup does not reach the authorize endpoint");
    assert.equal(await blockedFrame.getByTestId("oauth-start-error").count(), 0, "blocked popup does not show the old false timeout error");

    mark("retry after allowing new tabs reaches the Microsoft authorize endpoint");
    const popupRetryFrameNavigation = page.waitForEvent(
      "framenavigated",
      (frame) => frame.url() === `${webOrigin}/connections?popupRetry=1`,
    );
    await page.locator('iframe[title="Blocked Preview"]').evaluate((iframe, src) => {
      iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox");
      iframe.setAttribute("src", src);
    }, `${webOrigin}/connections?popupRetry=1`);
    await popupRetryFrameNavigation;
    await visible(blockedFrame.getByTestId("panel-integration-hub"));
    await blockedFrame.getByTestId("panel-integration-hub").locator("summary").first().click();
    const retryAfterBlockLink = blockedFrame.getByTestId("button-connect-outlook_calendar");
    const retryAfterBlockPage = await openMicrosoftAuthorizationTab(page, retryAfterBlockLink);
    await retryAfterBlockPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    assert.ok(new URL(retryAfterBlockPage.url()).searchParams.get("scope")?.split(" ").includes("Calendars.ReadWrite"));
    await retryAfterBlockPage.close();

    mark("sandbox with popup escape opens OAuth in a separate top-level page");
    connectionMode = "configured";
    await gotoAppPage(page, `${webOrigin}/connections`);
    await page.setContent(`<main><iframe title="Embedded Preview" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" style="display:block;width:1200px;height:900px;border:0" src="${webOrigin}/connections"></iframe></main>`);
    const embedded = page.frameLocator('iframe[title="Embedded Preview"]');
    await visible(embedded.getByTestId("panel-integration-hub"));
    await embedded.getByTestId("panel-integration-hub").locator("summary").first().click();
    const embeddedCalendarConnect = embedded.getByTestId("button-connect-outlook_calendar");
    await visible(embeddedCalendarConnect);
    assert.equal(await embeddedCalendarConnect.getAttribute("target"), "_blank");
    const calendarAuthPage = await openMicrosoftAuthorizationTab(page, embeddedCalendarConnect);
    await calendarAuthPage.waitForURL((url) => url.hostname === "login.microsoftonline.com", { timeout: 15_000 });
    const calendarAuthorization = new URL(calendarAuthPage.url());
    assert.ok(calendarAuthorization.searchParams.get("scope")?.split(" ").includes("Calendars.ReadWrite"));
    assert.match(calendarAuthorization.searchParams.get("state") ?? "", /\.outlook_calendar$/);
    assert.equal(new URL(page.url()).pathname, "/connections", "the original Preview remains open while Microsoft authorization uses a separate page");
    assert.equal(authorizeRequestPaths.at(-1), "/api/integration-hub/outlook_calendar/oauth/authorize",
      "the new tab requests the existing authenticated Calendar authorize endpoint");
    await calendarAuthPage.close();
    connectionMode = "configured";

    mark("missing Microsoft Secrets show exact keys and redirect URI from both entry points");
    const startsBeforeMissingSecrets = startCount;
    connectionMode = "missing";
    await gotoAppPage(page, `${webOrigin}/connections`);
    await page.getByTestId("panel-integration-hub").locator("summary").first().click();
    await visible(page.getByTestId("microsoft-oauth-setup-email"));
    const expectedCallback = `${webOrigin}/api/integration-hub/oauth/callback`;
    assert.equal(await page.getByTestId("microsoft-oauth-setup-email-callback-uri").innerText(), expectedCallback);
    const connectionSetupText = await page.getByTestId("microsoft-oauth-setup-email").innerText();
    for (const name of requiredSecrets) {
      assert.ok(connectionSetupText.includes(name), `Microsoft setup guidance lists ${name}`);
    }
    assert.equal(await page.getByTestId("button-connect-email").isDisabled(), true);
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
    await visible(page.getByTestId("microsoft-oauth-setup-inbox"));
    assert.equal(await page.getByTestId("microsoft-oauth-setup-inbox-callback-uri").innerText(), expectedCallback);
    await page.getByTestId("button-connect-outlook-inbox").click();
    await page.waitForURL((url) => url.pathname === "/connections", { timeout: 15_000 });
    await visible(page.getByTestId("microsoft-oauth-setup-email"));
    assert.equal(startCount, startsBeforeMissingSecrets, "missing configuration never starts an OAuth request");
    console.log("PASS: Outlook Email/Calendar OAuth opens in new top-level tabs, distinct return states work, and blocked popup guidance is retryable.");
  } finally {
    await Promise.all(openedAuthPages.filter((authPage) => !authPage.isClosed()).map((authPage) => authPage.close()));
    await browserContext.unroute(hubUrl, hubHandler);
    await browserContext.unroute(startUrl, startHandler);
    await browserContext.unroute("https://login.microsoftonline.com/**", mockAuthorizationPage);
    await gotoAppPage(page, `${webOrigin}/lead-inbox`);
  }
}

async function exerciseOutlookCalendarFlow(page: Page, webOrigin: string, mark: (step: string) => void) {
  let eventCreates = 0;
  let retryCalls = 0;
  let nextCreateStatus: "pending" | "failed" = "pending";
  const operationRecords: Record<string, unknown>[] = [];
  const hubHandler = async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    const provider = {
      id: "outlook_calendar",
      status: "connected",
      authMethod: "oauth",
      scopes: ["Calendars.ReadWrite"],
      grantedScopes: ["User.Read", "Mail.Read", "Calendars.ReadWrite"],
      lastSync: new Date().toISOString(),
      lastError: null,
      revocable: true,
      requiredSecrets: [],
      callbackUri: "/api/integration-hub/oauth/callback",
      features: ["calendar_events_read", "calendar_event_create_manual_confirmation"],
      limitations: ["manual_confirmation_required"],
      accountName: "Calendar fixture",
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ providers: [provider] }) });
  };
  const eventsHandler = async (route: Route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          events: [{
            id: "browser-calendar-event",
            subject: "Consultation fixture",
            startDateTime: "2030-01-02T10:00:00.000Z",
            endDateTime: "2030-01-02T10:30:00.000Z",
            timeZone: "UTC",
            showAs: "busy",
            isAllDay: false,
            location: "Online",
          }],
          startDateTime: "2030-01-01T00:00:00.000Z",
          endDateTime: "2030-01-08T00:00:00.000Z",
          checkedAt: new Date().toISOString(),
        }),
      });
      return;
    }
    eventCreates += 1;
    const request = route.request().postDataJSON();
    assert.equal(request.confirmed, true);
    assert.ok(request.idempotencyKey);
    const operationRecord = {
      id: null,
      operationId: request.idempotencyKey,
      status: nextCreateStatus,
      eventId: null,
      subject: request.subject,
      startDateTime: request.startDateTime,
      endDateTime: request.endDateTime,
      errorCode: nextCreateStatus === "failed" ? "OUTLOOK_CALENDAR_PERMISSION_REQUIRED" : null,
      canRetry: nextCreateStatus === "pending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    operationRecords.push(operationRecord);
    await route.fulfill({
      status: nextCreateStatus === "pending" ? 202 : 200,
      contentType: "application/json",
      body: JSON.stringify(operationRecord),
    });
  };
  const operationsMatcher = (url: URL) =>
    url.pathname.includes("/api/integration-hub/outlook-calendar/event-operations");
  const operationsHandler = async (route: Route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ operations: operationRecords }),
      });
      return;
    }
    assert.equal(route.request().method(), "POST");
    retryCalls += 1;
    const operationId = new URL(route.request().url()).pathname.split("/").at(-2);
    const operationRecord = operationRecords.find((operation) => operation.operationId === operationId);
    assert.ok(operationRecord, "The operation is persisted before a retry is offered");
    Object.assign(operationRecord, {
      id: "browser-created-event",
      status: "saved",
      eventId: "browser-created-event",
      errorCode: null,
      canRetry: false,
      updatedAt: new Date().toISOString(),
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(operationRecord),
    });
  };
  await page.route("**/api/integration-hub", hubHandler);
  await page.route("**/api/integration-hub/outlook-calendar/events**", eventsHandler);
  await page.route(operationsMatcher, operationsHandler);
  try {
    mark("Outlook Calendar operation status survives reload, retries from saved intent, and never reports failure as success");
    await page.goto(`${webOrigin}/connections`);
    await page.getByTestId("panel-integration-hub").locator("summary").first().click();
    await visible(page.getByTestId("integration-outlook_calendar"));
    await visible(page.getByTestId("button-read-outlook-calendar"));
    assert.equal(eventCreates, 0, "Opening Connections does not create calendar events");
    await page.getByTestId("button-read-outlook-calendar").click();
    await visible(page.getByTestId("outlook-calendar-events"));
    assert.match(await page.getByTestId("outlook-calendar-events").innerText(), /Consultation fixture/);

    await page.locator("aside").getByTestId("button-lang-es").click();
    await page.getByTestId("button-create-outlook-event").click();
    await visible(page.getByTestId("dialog-outlook-calendar-event"));
    assert.match(await page.getByTestId("dialog-outlook-calendar-event").innerText(), /Preparar evento de Outlook/);
    await page.getByLabel("Título").fill("Cita confirmada de prueba");
    await page.getByLabel("Inicio").fill("2030-01-02T11:00");
    await page.getByLabel("Fin").fill("2030-01-02T11:30");
    await page.getByTestId("button-preview-outlook-event").click();
    await visible(page.getByTestId("outlook-event-preview"));
    assert.equal(eventCreates, 0, "Preview does not call the create endpoint");
    await page.getByTestId("button-confirm-create-outlook-event").click();
    await visible(page.getByText("Evento pendiente de verificación").last());
    assert.equal(eventCreates, 1, "Only the explicit final confirmation sends the event request");
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByTestId("panel-integration-hub").locator("summary").first().click();
    const operationList = page.getByTestId("outlook-calendar-operations");
    await visible(operationList);
    assert.match(await operationList.innerText(), /Resultado pendiente de verificar/,
      "A reload restores the pending operation from the API");
    const retryResponsePromise = page.waitForResponse((response) =>
      new URL(response.url()).pathname.includes("/outlook-calendar/event-operations/")
      && response.request().method() === "POST");
    await operationList.getByRole("button").click();
    const retryResponse = await retryResponsePromise;
    assert.equal(retryCalls, 1,
      `The retry request should be handled by the isolated fixture (${new URL(retryResponse.url()).pathname})`);
    assert.equal(retryResponse.status(), 200, "The retry endpoint returns its reconciled operation");
    assert.equal((await retryResponse.json() as { status: string }).status, "saved");
    await visible(operationList.getByText("Guardado"));
    assert.equal(retryCalls, 1, "The explicit retry reconciles the saved operation");
    assert.equal(eventCreates, 1, "Recovery does not post a new event");
    await page.locator("aside").getByTestId("button-lang-it").click();
    assert.match(await operationList.innerText(), /Salvato/,
      "The saved status is translated into Italian");

    nextCreateStatus = "failed";
    await page.getByTestId("button-create-outlook-event").click();
    await page.getByLabel("Titolo").fill("Cita rechazada de prueba");
    await page.getByLabel("Inizio").fill("2030-01-03T11:00");
    await page.getByLabel("Fine").fill("2030-01-03T11:30");
    await page.getByTestId("button-preview-outlook-event").click();
    await page.getByTestId("button-confirm-create-outlook-event").click();
    await visible(page.getByTestId("outlook-event-error"));
    assert.match(await page.getByTestId("outlook-event-error").innerText(), /Permessi Calendar insufficienti/);
    assert.equal(await page.getByText("Evento salvato in Outlook Calendar").count(), 0,
      "A failed operation never displays a saved-success message");
    assert.equal(eventCreates, 2);
  } finally {
    await page.unroute("**/api/integration-hub", hubHandler);
    await page.unroute("**/api/integration-hub/outlook-calendar/events**", eventsHandler);
    await page.unroute(operationsMatcher, operationsHandler);
  }
}

async function exerciseManualLeadMessageEditing(page: Page, webOrigin: string, mark: (step: string) => void) {
  const suffix = randomUUID();
  const originalText = "wyuroiqe";
  const updatedText = "Automatizzare richieste e appuntamenti della clinica.";
  const manualResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
    data: {
      source: "manual",
      name: "Mario Test",
      companyName: "Clinica Demo Test",
      email: `manual-edit-${suffix}@example.test`,
      originalMessage: originalText,
    },
  });
  assert.equal(manualResponse.status(), 201);
  const manualLead = (await manualResponse.json() as { lead: { id: string } }).lead;
  const manualMessagesResponse = await page.request.get(`${webOrigin}/api/lead-inbox/${manualLead.id}/messages`);
  assert.equal(manualMessagesResponse.status(), 200);
  const manualMessages = await manualMessagesResponse.json() as Array<{
    id: string; source: string; receivedAt: string; originalMessage: string; editedAt: string | null;
  }>;
  assert.equal(manualMessages.length, 1);
  const message = manualMessages[0]!;
  assert.equal(message.source, "manual");
  assert.equal(message.originalMessage, originalText);
  assert.equal(message.editedAt, null);

  const externalText = "Messaggio esterno originale del test.";
  const externalResponse = await page.request.post(`${webOrigin}/api/lead-inbox`, {
    headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
    data: {
      source: "email",
      name: `Contatto esterno ${suffix}`,
      companyName: `Azienda esterna ${suffix}`,
      email: `external-edit-${suffix}@example.test`,
      originalMessage: externalText,
    },
  });
  assert.equal(externalResponse.status(), 201);
  const externalLead = (await externalResponse.json() as { lead: { id: string } }).lead;
  const externalMessagesResponse = await page.request.get(`${webOrigin}/api/lead-inbox/${externalLead.id}/messages`);
  const externalMessages = await externalMessagesResponse.json() as Array<{
    id: string; source: string; originalMessage: string;
  }>;
  const externalMessage = externalMessages[0]!;
  assert.equal(externalMessage.source, "email");

  mark("edit manual lead message, cancel, blank validation, conflict and retry");
  await page.goto(`${webOrigin}/lead-inbox`);
  await visible(page.getByTestId(`button-open-lead-${manualLead.id}`));
  await page.getByTestId(`button-open-lead-${manualLead.id}`).click();
  const article = page.getByTestId(`message-lead-${message.id}`);
  await visible(article);
  const receivedDateBefore = await page.getByTestId(`message-date-${message.id}`).innerText();
  await visible(article.getByText("Manuale", { exact: true }));
  assert.equal(await article.getByText(originalText, { exact: true }).count(), 1);

  const editButton = page.getByTestId(`button-edit-message-${message.id}`);
  await visible(editButton);
  await editButton.focus();
  await page.keyboard.press("Enter");
  const editor = page.getByTestId(`textarea-edit-message-${message.id}`);
  await visible(editor);
  await editor.fill("Testo da annullare.");
  await page.getByTestId(`button-cancel-message-${message.id}`).click();
  await visible(article.getByText(originalText, { exact: true }));
  assert.equal(await page.getByTestId(`message-edited-${message.id}`).count(), 0);

  await page.getByTestId(`button-edit-message-${message.id}`).click();
  await editor.fill("   ");
  assert.equal(await page.getByTestId(`button-save-message-${message.id}`).isDisabled(), true,
    "blank/whitespace text cannot be submitted");
  await page.getByTestId(`button-cancel-message-${message.id}`).click();

  await page.getByTestId(`button-edit-message-${message.id}`).click();
  await editor.fill(updatedText);
  const editUrl = `${webOrigin}/api/lead-inbox/${manualLead.id}/messages/${message.id}`;
  const editRoutePattern = `**/api/lead-inbox/${manualLead.id}/messages/${message.id}`;
  await page.route(editRoutePattern, async (route) => {
    if (route.request().method() === "PATCH") {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: "MESSAGE_EDIT_CONFLICT" }),
      });
    } else {
      await route.continue();
    }
  });
  const conflictPromise = page.waitForResponse((response) =>
    response.url() === editUrl && response.request().method() === "PATCH");
  await page.getByTestId(`button-save-message-${message.id}`).click();
  const conflict = await conflictPromise;
  assert.equal(conflict.status(), 409);
  await visible(page.getByTestId(`message-edit-error-${message.id}`));
  assert.match(await page.getByTestId(`message-edit-error-${message.id}`).innerText(), /Il messaggio è cambiato altrove/);
  assert.equal(await editor.inputValue(), updatedText, "the draft remains available after an error");
  await page.unroute(editRoutePattern);

  const savePromise = page.waitForResponse((response) =>
    response.url() === editUrl && response.request().method() === "PATCH");
  await page.getByTestId(`button-save-message-${message.id}`).click();
  const saved = await savePromise;
  if (saved.status() !== 200) {
    let errorCode = "NO_ERROR_CODE";
    try {
      const responseBody = await saved.json() as { error?: unknown };
      if (typeof responseBody.error === "string") errorCode = responseBody.error;
    } catch {
      // Keep the diagnostic limited to status/code and never log response bodies.
    }
    throw new Error(`Manual message update returned ${saved.status()} (${errorCode})`);
  }
  const savedMessage = await saved.json() as { source: string; receivedAt: string; originalMessage: string; editedAt: string | null };
  assert.equal(savedMessage.source, "manual");
  assert.equal(savedMessage.originalMessage, updatedText);
  assert.ok(savedMessage.editedAt);
  assert.equal(savedMessage.receivedAt, message.receivedAt);
  await visible(page.getByTestId(`message-edited-${message.id}`));
  assert.equal(await page.getByTestId(`message-date-${message.id}`).innerText(), receivedDateBefore,
    "editing does not change the original received date");
  await visible(article.getByText(updatedText, { exact: true }));
  assert.equal(await article.getByText("Manuale", { exact: true }).count(), 1,
    "editing does not change message provenance");
  await visible(page.getByTestId(`text-lead-preview-${manualLead.id}`));
  await page.getByTestId(`text-lead-preview-${manualLead.id}`).getByText(updatedText, { exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("text-detail-lead-name").innerText(), "Mario Test");

  mark("manual message edit persists after reload and is fully translated");
  await page.reload();
  await visible(page.getByTestId(`button-open-lead-${manualLead.id}`));
  await page.getByTestId(`button-open-lead-${manualLead.id}`).click();
  const reloadedArticle = page.getByTestId(`message-lead-${message.id}`);
  await visible(reloadedArticle.getByText(updatedText, { exact: true }));
  await visible(reloadedArticle.getByTestId(`message-edited-${message.id}`));
  assert.equal(await page.getByTestId(`message-date-${message.id}`).innerText(), receivedDateBefore);
  assert.equal(await page.getByTestId(`text-lead-preview-${manualLead.id}`).innerText(), updatedText);

  const spanishSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok());
  await page.locator("aside").getByTestId("button-lang-es").click();
  await spanishSave;
  await visible(reloadedArticle.getByTestId(`button-edit-message-${message.id}`));
  await visible(reloadedArticle.getByText("Editado", { exact: true }));
  await reloadedArticle.getByTestId(`button-edit-message-${message.id}`).click();
  await visible(reloadedArticle.getByTestId(`button-save-message-${message.id}`));
  assert.equal(await reloadedArticle.getByTestId(`button-save-message-${message.id}`).innerText(), "Guardar");
  assert.equal(await reloadedArticle.getByTestId(`button-cancel-message-${message.id}`).innerText(), "Cancelar");
  await reloadedArticle.getByTestId(`button-cancel-message-${message.id}`).click();
  const italianSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok());
  await page.locator("aside").getByTestId("button-lang-it").click();
  await italianSave;
  await visible(reloadedArticle.getByTestId(`button-edit-message-${message.id}`));

  mark("external lead messages stay immutable in UI and API");
  await page.goto(`${webOrigin}/lead-inbox`);
  await visible(page.getByTestId(`button-open-lead-${externalLead.id}`));
  await page.getByTestId(`button-open-lead-${externalLead.id}`).click();
  const externalArticle = page.getByTestId(`message-lead-${externalMessage.id}`);
  await visible(externalArticle.getByText(externalText, { exact: true }));
  assert.equal(await externalArticle.getByTestId(`button-edit-message-${externalMessage.id}`).count(), 0);
  const externalEditAttempt = await page.request.patch(
    `${webOrigin}/api/lead-inbox/${externalLead.id}/messages/${externalMessage.id}`,
    {
      headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
      data: { originalMessage: "Tentativo di modifica.", expectedOriginalMessage: externalText },
    },
  );
  assert.equal(externalEditAttempt.status(), 403);
  assert.equal(await externalArticle.getByText(externalText, { exact: true }).count(), 1);
  console.log("PASS: manual message editing, cancel/empty/conflict handling, draft retry, persistence, IT/ES, and immutable external messages.");
}

async function exerciseActivityDeletion(page: Page, browser: Browser, webOrigin: string, mark: (step: string) => void) {
  const suffix = randomUUID();
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const clientResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers, data: { kind: "client", title: `Delete activity QA client ${suffix}`, contact: "Isolated contact" },
  });
  assert.equal(clientResponse.status(), 201);
  const client = await clientResponse.json() as { id: string; kind: string };
  const opportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers,
    data: {
      kind: "opportunity",
      title: `Delete activity QA opportunity ${suffix}`,
      clientId: client.id,
      source: "manual",
      status: "new",
      nextAction: "Review test activity",
      nextActionDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    },
  });
  assert.equal(opportunityResponse.status(), 201);
  const opportunity = await opportunityResponse.json() as { id: string; title: string };
  const projectResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers,
    data: { kind: "project", title: `Delete activity QA project ${suffix}`, clientId: client.id, status: "active" },
  });
  assert.equal(projectResponse.status(), 201);
  const project = await projectResponse.json() as { id: string; title: string };
  const emptyClientResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers, data: { kind: "client", title: `Empty timeline QA client ${suffix}` },
  });
  assert.equal(emptyClientResponse.status(), 201);
  const emptyClient = await emptyClientResponse.json() as { id: string };
  const updateOpportunityStage = async (status: "qualified" | "conversation") => {
    const recordsResponse = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(recordsResponse.status(), 200);
    const record = (await recordsResponse.json() as Array<Record<string, unknown>>).find((item) => item.id === opportunity.id);
    assert.ok(record);
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...data } = record;
    const response = await page.request.put(`${webOrigin}/api/records/${opportunity.id}`, {
      headers, data: { ...data, status },
    });
    assert.equal(response.status(), 200);
  };
  await updateOpportunityStage("qualified");
  await updateOpportunityStage("conversation");
  const activityUrl = `${webOrigin}/api/opportunities/${opportunity.id}/activities`;
  const openActivityTitle = `Manual activity ${suffix}`;
  const dueDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  mark("create a manual activity from the authenticated activity page");
  await page.goto(`${webOrigin}/activities`);
  await visible(page.getByTestId("button-new-activity"));
  await page.getByTestId("button-new-activity").click();
  await visible(page.getByTestId("quick-form-activity"));
  await page.getByTestId("quick-activity-opportunity").selectOption(opportunity.id);
  await page.getByTestId("quick-activity-title").fill(openActivityTitle);
  await page.getByTestId("quick-activity-date").fill(dueDate);
  const manualCreateResponse = page.waitForResponse((response) =>
    response.url() === activityUrl && response.request().method() === "POST");
  await page.getByTestId("quick-save-activity").click();
  const manualCreate = await manualCreateResponse;
  assert.equal(manualCreate.status(), 201);
  const manualActivity = await manualCreate.json() as { id: string; title: string; status: string };
  assert.equal(manualActivity.title, openActivityTitle);
  await visible(page.getByTestId(`row-activity-${manualActivity.id}`));

  mark("cancel manual edits, retry a failed save, and verify the saved title");
  const manualRow = page.getByTestId(`row-activity-${manualActivity.id}`);
  await manualRow.getByTestId(`button-edit-${manualActivity.id}`).click();
  const activityEditor = page.getByTestId("dialog-activity-editor");
  await visible(activityEditor);
  await visible(activityEditor.getByTestId("input-activity-title"));
  await activityEditor.getByTestId("input-activity-title").fill(`Cancelled ${suffix}`);
  await activityEditor.getByTestId("button-cancel-activity").click();
  await manualRow.getByTestId(`text-activity-title-${manualActivity.id}`).getByText(openActivityTitle, { exact: true }).waitFor();
  await manualRow.getByTestId(`button-edit-${manualActivity.id}`).click();
  await visible(activityEditor.getByTestId("input-activity-title"));
  await activityEditor.getByTestId("input-activity-title").fill(`Edited activity ${suffix}`);
  const updateUrl = `${webOrigin}/api/activities/${manualActivity.id}`;
  let updateAttempts = 0;
  await page.route(updateUrl, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    updateAttempts++;
    if (updateAttempts === 1) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "TEMPORARY_FAILURE" }) });
    }
    return route.continue();
  });
  const failedUpdate = page.waitForResponse((response) =>
    response.url() === updateUrl && response.request().method() === "PUT");
  await activityEditor.getByTestId("button-save-activity").click();
  assert.equal((await failedUpdate).status(), 503);
  await visible(page.getByText("Salvataggio non riuscito", { exact: true }));
  await visible(activityEditor);
  const successfulUpdate = page.waitForResponse((response) =>
    response.url() === updateUrl && response.request().method() === "PUT");
  await activityEditor.getByTestId("button-save-activity").click();
  assert.equal((await successfulUpdate).status(), 200);
  await activityEditor.waitFor({ state: "hidden" });
  await page.unroute(updateUrl);
  await visible(page.getByTestId(`row-activity-${manualActivity.id}`).getByText(`Edited activity ${suffix}`, { exact: true }));
  manualActivity.title = `Edited activity ${suffix}`;

  mark("client timeline combines activity and stage changes and opens linked records in Spanish");
  const spanishSettings = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT" && response.ok());
  await page.locator("aside").getByTestId("button-lang-es").click();
  await spanishSettings;
  await page.goto(`${webOrigin}/clients`);
  await visible(page.getByTestId(`button-edit-${client.id}`));
  await page.getByTestId(`button-edit-${client.id}`).click();
  await visible(page.getByTestId("client-workspace"));
  await page.getByRole("tab", { name: /Cronología/ }).click();
  await visible(page.getByTestId("client-commercial-timeline"));
  await visible(page.getByTestId(`client-timeline-entry-${manualActivity.id}`).getByText(manualActivity.title, { exact: true }));
  const timelineUrl = `${webOrigin}/api/opportunities/${opportunity.id}/timeline`;
  const otherSessionContext = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  const otherSessionPage = await otherSessionContext.newPage();
  try {
    mark("another signed-in browser session creates an activity and the open timeline refreshes automatically");
    const otherSessionAuth = await otherSessionPage.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(otherSessionAuth.status(), 200, "the second browser context has an authenticated session");
    const remoteActivityTitle = `Other session activity ${suffix}`;
    const remoteActivityResponse = await otherSessionPage.request.post(activityUrl, {
      headers,
      data: {
        type: "follow_up",
        title: remoteActivityTitle,
        description: "Created in a separate authenticated browser context",
        dueDate,
        status: "open",
        priority: "normal",
      },
    });
    assert.equal(remoteActivityResponse.status(), 201);
    const remoteActivity = await remoteActivityResponse.json() as { id: string; title: string };
    await page.getByTestId(`client-timeline-entry-${remoteActivity.id}`)
      .waitFor({ state: "visible", timeout: 25_000 });
    await visible(page.getByTestId(`client-timeline-entry-${remoteActivity.id}`).getByText(remoteActivityTitle, { exact: true }));

    mark("manual timeline refresh reflects activity edits and removals from another session");
    const remoteActivityUpdate = await otherSessionPage.request.put(`${webOrigin}/api/activities/${remoteActivity.id}`, {
      headers,
      data: {
        type: "follow_up",
        title: `Edited remotely ${suffix}`,
        description: "Updated in a separate authenticated browser context",
        dueDate,
        status: "open",
        priority: "normal",
      },
    });
    assert.equal(remoteActivityUpdate.status(), 200);
    const refreshTimeline = async () => {
      const refreshedTimeline = page.waitForResponse((response) =>
        response.url() === timelineUrl && response.request().method() === "GET");
      await page.getByTestId("button-refresh-client-timeline").click();
      assert.equal((await refreshedTimeline).status(), 200);
    };
    await refreshTimeline();
    await visible(page.getByTestId(`client-timeline-entry-${remoteActivity.id}`).getByText(`Edited remotely ${suffix}`, { exact: true }));
    assert.equal(await page.getByTestId(`client-timeline-entry-${remoteActivity.id}`).getByText(remoteActivityTitle, { exact: true }).count(), 0,
      "manual refresh replaces the activity's stale title");

    const remoteActivityDelete = await otherSessionPage.request.delete(`${webOrigin}/api/activities/${remoteActivity.id}`, { headers });
    assert.equal(remoteActivityDelete.status(), 204);
    await refreshTimeline();
    await page.getByTestId(`client-timeline-entry-${remoteActivity.id}`).waitFor({ state: "detached" });
  } finally {
    await otherSessionContext.close();
  }
  const expectedTimelineResponse = await page.request.get(`${webOrigin}/api/opportunities/${opportunity.id}/timeline`);
  assert.equal(expectedTimelineResponse.status(), 200);
  const expectedTimeline = await expectedTimelineResponse.json() as Array<{ id: string; entryType: string; occurredAt: string }>;
  assert.ok(expectedTimeline.some((entry) => entry.entryType === "stage_change"));
  assert.ok(expectedTimeline.some((entry) => entry.id === manualActivity.id && entry.entryType === "activity"));
  assert.deepEqual(
    expectedTimeline.map((entry) => entry.occurredAt),
    [...expectedTimeline.map((entry) => entry.occurredAt)].sort((left, right) => right.localeCompare(left)),
    "the API timeline orders stage changes and activities newest first",
  );
  const renderedTimelineIds = await page.getByTestId("client-commercial-timeline")
    .locator('[data-testid^="client-timeline-entry-"]')
    .evaluateAll((nodes) => nodes.map((node) =>
      (node as { getAttribute: (name: string) => string | null }).getAttribute("data-testid")?.replace("client-timeline-entry-", "")));
  assert.deepEqual(renderedTimelineIds, expectedTimeline.map((entry) => entry.id),
    "the client workspace displays activities and stage changes in the same chronological order");
  assert.equal(await page.getByText("Actividad y etapas", { exact: true }).count(), 0);
  const activityTimelineEntry = expectedTimeline.find((entry) => entry.id === manualActivity.id);
  assert.ok(activityTimelineEntry);
  await page.getByTestId(`button-open-timeline-opportunity-${manualActivity.id}`).click();
  await page.waitForURL((url) => url.pathname === "/opportunities");
  await visible(page.getByTestId(`timeline-opportunity-${opportunity.id}`));
  await visible(page.getByTestId(`timeline-opportunity-${opportunity.id}`).getByText(manualActivity.title, { exact: true }));
  assert.equal(await page.getByRole("tab", { name: /Cronología/ }).count(), 0,
    "opening the related opportunity keeps the Spanish interface and opens the linked opportunity record");

  await page.goto(`${webOrigin}/clients`);
  await visible(page.getByTestId(`button-edit-${client.id}`));
  await page.getByTestId(`button-edit-${client.id}`).click();
  await visible(page.getByTestId("client-workspace"));
  await page.getByRole("tab", { name: /Proyectos/ }).click();
  await visible(page.getByTestId(`button-open-client-project-${project.id}`));
  await page.getByTestId(`button-open-client-project-${project.id}`).click();
  await page.waitForURL((url) => url.pathname === "/projects");
  await visible(page.getByTestId("input-title"));
  assert.equal(await page.getByTestId("input-title").inputValue(), project.title,
    "project navigation opens the exact linked project while retaining the Spanish interface");

  await page.getByTestId("button-cancel").click();
  await page.goto(`${webOrigin}/clients`);
  await visible(page.getByTestId(`button-edit-${emptyClient.id}`));
  await page.getByTestId(`button-edit-${emptyClient.id}`).click();
  await visible(page.getByTestId("client-workspace"));
  await page.getByRole("tab", { name: /Cronología/ }).click();
  await visible(page.getByTestId("empty-client-timeline"));
  assert.ok((await page.getByTestId("empty-client-timeline").innerText()).includes(
    "No hay actividad ni cambios de etapa registrados para este cliente.",
  ));

  await page.getByTestId("button-cancel").click();
  const italianSettings = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT" && response.ok());
  await page.locator("aside").getByTestId("button-lang-it").click();
  await italianSettings;
  await page.goto(`${webOrigin}/clients`);
  await visible(page.getByTestId(`button-edit-${emptyClient.id}`));
  await page.getByTestId(`button-edit-${emptyClient.id}`).click();
  await visible(page.getByTestId("client-workspace"));
  await page.getByRole("tab", { name: /Cronologia/ }).click();
  await visible(page.getByTestId("empty-client-timeline"));
  assert.ok((await page.getByTestId("empty-client-timeline").innerText()).includes(
    "Nessuna attività o transizione di fase registrata per questo cliente.",
  ));
  await page.getByTestId("button-cancel").click();
  await page.goto(`${webOrigin}/activities`);
  await visible(page.getByTestId(`row-activity-${manualActivity.id}`));

  const createActivity = async (title: string, status: "open" | "completed") => {
    const response = await page.request.post(activityUrl, {
      headers,
      data: {
        type: "follow_up", title, description: "Disposable isolated QA data",
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), status, priority: "normal",
      },
    });
    assert.equal(response.status(), 201);
    return await response.json() as { id: string; title: string; status: string };
  };
  const openActivity = manualActivity;
  const completedActivity = await createActivity(`Completed delete ${suffix}`, "completed");
  await page.reload();
  await visible(page.getByTestId(`row-activity-${completedActivity.id}`));

  mark("activity delete cancellation and exact-title warning");
  const openRow = page.getByTestId(`row-activity-${openActivity.id}`);
  const openDeleteButton = page.getByTestId(`button-delete-activity-${openActivity.id}`);
  await visible(openRow);
  await visible(openDeleteButton);
  await openDeleteButton.click();
  await visible(page.getByTestId("dialog-delete-activity"));
  assert.equal(
    await page.getByTestId("text-delete-activity-title").innerText(),
    `Eliminare “${openActivity.title}”?`,
  );
  assert.ok((await page.getByTestId("dialog-delete-activity").innerText()).includes(
    "Verrà eliminata solo questa attività",
  ));
  await page.getByTestId("button-cancel-delete-activity").click();
  assert.equal(await openRow.count(), 1, "Cancel leaves the activity untouched");
  await page.waitForFunction((testId) => {
    const browserDocument = (globalThis as unknown as {
      document: { querySelector: (selector: string) => unknown; activeElement: unknown };
    }).document;
    const trigger = browserDocument.querySelector(`[data-testid="${testId}"]`);
    return trigger === browserDocument.activeElement;
  }, `button-delete-activity-${openActivity.id}`);

  mark("keyboard confirmation and activity deletion error/retry");
  const completedDeleteButton = page.getByTestId(`button-delete-activity-${completedActivity.id}`);
  await completedDeleteButton.focus();
  await page.keyboard.press("Enter");
  const completedDeleteDialog = page.getByTestId("dialog-delete-activity");
  await visible(completedDeleteDialog);
  await page.keyboard.press("Escape");
  await completedDeleteDialog.waitFor({ state: "hidden" });
  await page.waitForFunction((testId) => {
    const browserDocument = (globalThis as unknown as {
      document: { querySelector: (selector: string) => unknown; activeElement: unknown };
    }).document;
    const trigger = browserDocument.querySelector(`[data-testid="${testId}"]`);
    return trigger === browserDocument.activeElement;
  }, `button-delete-activity-${completedActivity.id}`);

  const deleteUrl = `${webOrigin}/api/activities/${openActivity.id}`;
  let deleteAttempts = 0;
  await page.route(deleteUrl, async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deleteAttempts++;
    await new Promise((resolve) => setTimeout(resolve, 180));
    if (deleteAttempts === 1) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "TEMPORARY_FAILURE" }) });
    }
    return route.continue();
  });
  await openDeleteButton.click();
  const confirmDelete = page.getByTestId("button-confirm-delete-activity");
  const failedDelete = page.waitForResponse((response) =>
    response.url() === deleteUrl && response.request().method() === "DELETE")
    .then((response) => ({ response }), (error: Error) => ({ error }));
  await confirmDelete.click();
  await page.waitForFunction((testId) => {
    const button = (globalThis as unknown as {
      document: { querySelector: (selector: string) => { disabled?: boolean } | null };
    }).document.querySelector(`[data-testid="${testId}"]`);
    return button?.disabled === true;
  }, "button-confirm-delete-activity", { timeout: 2_000 });
  const failedDeleteResult = await failedDelete;
  if ("error" in failedDeleteResult) {
    throw new Error(`Activity delete response wait failed (closed=${page.isClosed()}, url=${page.url()}): ${failedDeleteResult.error.message}`);
  }
  assert.equal(failedDeleteResult.response.status(), 503);
  await visible(page.getByText("Eliminazione non riuscita. Riprova.", { exact: true }));
  assert.equal(await openRow.count(), 1, "A failed delete preserves the activity");
  const retriedDelete = page.waitForResponse((response) =>
    response.url() === deleteUrl && response.request().method() === "DELETE");
  await page.getByTestId("button-confirm-delete-activity").click();
  assert.equal((await retriedDelete).status(), 204);
  await openRow.waitFor({ state: "detached" });
  await page.unroute(deleteUrl);

  mark("delete completed activity from edit detail and preserve linked records");
  await page.getByTestId(`button-edit-${completedActivity.id}`).click();
  await visible(page.getByTestId("dialog-activity-editor"));
  await page.getByTestId("button-delete-activity-from-editor").click();
  await visible(page.getByTestId("dialog-delete-activity"));
  const completedDeleteResponse = page.waitForResponse((response) =>
    response.url() === `${webOrigin}/api/activities/${completedActivity.id}`
    && response.request().method() === "DELETE");
  await page.getByTestId("button-confirm-delete-activity").click();
  assert.equal((await completedDeleteResponse).status(), 204);
  await page.getByTestId(`row-activity-${completedActivity.id}`).waitFor({ state: "detached" });

  mark("Spanish mobile activity delete");
  const spanishActivity = await createActivity(`Spanish delete ${suffix}`, "open");
  const languageSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT" && response.ok());
  await page.locator("aside").getByTestId("button-lang-es").click();
  await languageSave;
  await page.setViewportSize({ width: 390, height: 760 });
  await page.reload();
  const spanishRow = page.getByTestId(`row-activity-${spanishActivity.id}`);
  const spanishDeleteButton = page.getByTestId(`button-delete-activity-${spanishActivity.id}`);
  await visible(spanishRow);
  await visible(spanishDeleteButton);
  await spanishDeleteButton.click();
  await visible(page.getByTestId("dialog-delete-activity"));
  assert.equal(await page.getByTestId("text-delete-activity-title").innerText(), `¿Eliminar “${spanishActivity.title}”?`);
  assert.ok((await page.getByTestId("dialog-delete-activity").innerText()).includes(
    "Se eliminará únicamente esta actividad",
  ));
  const spanishDeleteResponse = page.waitForResponse((response) =>
    response.url() === `${webOrigin}/api/activities/${spanishActivity.id}`
    && response.request().method() === "DELETE");
  await page.getByTestId("button-confirm-delete-activity").click();
  assert.equal((await spanishDeleteResponse).status(), 204);
  await spanishRow.waitFor({ state: "detached" });

  mark("already deleted activity refresh and linked-record integrity");
  const alreadyDeleted = await createActivity(`Already deleted ${suffix}`, "completed");
  await page.reload();
  const staleRow = page.getByTestId(`row-activity-${alreadyDeleted.id}`);
  await visible(staleRow);
  const externalDelete = await page.request.delete(`${webOrigin}/api/activities/${alreadyDeleted.id}`, { headers });
  assert.equal(externalDelete.status(), 204);
  await staleRow.getByTestId(`button-delete-activity-${alreadyDeleted.id}`).click();
  const staleDeleteResponse = page.waitForResponse((response) =>
    response.url() === `${webOrigin}/api/activities/${alreadyDeleted.id}`
    && response.request().method() === "DELETE");
  await page.getByTestId("button-confirm-delete-activity").click();
  assert.equal((await staleDeleteResponse).status(), 404);
  await visible(page.getByText("La actividad ya se eliminó o ya no está disponible", { exact: true }));
  await staleRow.waitFor({ state: "detached" });

  const recordsResponse = await page.request.get(`${webOrigin}/api/records`);
  assert.equal(recordsResponse.status(), 200);
  const records = await recordsResponse.json() as Array<{ id: string; kind: string }>;
  assert.ok(records.some((record) => record.id === opportunity.id && record.kind === "opportunity"));
  assert.ok(records.some((record) => record.id === client.id && record.kind === "client"));
  const timelineResponse = await page.request.get(`${webOrigin}/api/opportunities/${opportunity.id}/timeline`);
  assert.equal(timelineResponse.status(), 200);
  const timeline = await timelineResponse.json() as Array<{ id: string; entryType: string }>;
  assert.ok(timeline.some((entry) => entry.entryType === "stage_change"));
  assert.ok(!timeline.some((entry) => entry.entryType === "activity"));
  await page.reload();
  assert.equal(await page.getByTestId(`row-activity-${openActivity.id}`).count(), 0);
  assert.equal(await page.getByTestId(`row-activity-${completedActivity.id}`).count(), 0);
  assert.equal(await page.getByTestId(`row-activity-${spanishActivity.id}`).count(), 0);
  await exercisePartialClientTimeline(page, webOrigin, mark);
  console.log("PASS: authenticated manual activity create/edit/cancel, transient save retry, unified client timeline, linked-record navigation, bilingual empty states, and isolated deletion confirmations.");
}

async function exercisePartialClientTimeline(page: Page, webOrigin: string, mark: (step: string) => void) {
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const suffix = randomUUID();
  const setLocale = async (locale: "it" | "es") => {
    const button = page.locator("aside").getByTestId(`button-lang-${locale}`);
    await visible(button);
    if (await button.getAttribute("aria-pressed") === "true") return;
    const saved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT" && response.ok());
    await button.click();
    await saved;
  };
  const exerciseLocale = async (locale: "it" | "es") => {
    await setLocale(locale);
    const clientResponse = await page.request.post(`${webOrigin}/api/records`, {
      headers, data: { kind: "client", title: `Partial timeline ${locale} ${suffix}` },
    });
    assert.equal(clientResponse.status(), 201, `create partial-timeline client: ${await clientResponse.text()}`);
    const client = await clientResponse.json() as { id: string };
    const createOpportunity = async (title: string) => {
      const response = await page.request.post(`${webOrigin}/api/records`, {
        headers,
        data: {
          kind: "opportunity",
          title,
          clientId: client.id,
          source: "manual",
          status: "new",
          nextAction: "Review the recovered timeline",
          nextActionDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        },
      });
      assert.equal(response.status(), 201, `create linked timeline opportunity: ${await response.text()}`);
      return await response.json() as { id: string; title: string };
    };
    const successfulOpportunity = await createOpportunity(`Available history ${locale} ${suffix}`);
    const recoveringOpportunity = await createOpportunity(`Recovering history ${locale} ${suffix}`);
    const activityTitle = `Visible timeline entry ${locale} ${suffix}`;
    const activityResponse = await page.request.post(`${webOrigin}/api/opportunities/${successfulOpportunity.id}/activities`, {
      headers,
      data: {
        type: "follow_up",
        title: activityTitle,
        description: "Timeline partial-failure recovery fixture",
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        status: "open",
        priority: "normal",
      },
    });
    assert.equal(activityResponse.status(), 201, `create successful-history activity: ${await activityResponse.text()}`);
    const activity = await activityResponse.json() as { id: string };

    const failedTimelineUrl = `${webOrigin}/api/opportunities/${recoveringOpportunity.id}/timeline`;
    let failedAttempts = 0;
    let successfulTimelineReads = 0;
    const timelineRoute = /\/api\/opportunities\/[^/]+\/timeline$/;
    await page.route(timelineRoute, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      if (route.request().url() === failedTimelineUrl) {
        failedAttempts += 1;
        if (failedAttempts <= 2) {
          return route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "TEMPORARY_FAILURE" }),
          });
        }
      } else if (route.request().url() === `${webOrigin}/api/opportunities/${successfulOpportunity.id}/timeline`) {
        successfulTimelineReads += 1;
      }
      return route.continue();
    });

    try {
      mark(`client timeline partial failure and retry in ${locale === "it" ? "Italian" : "Spanish"}`);
      await page.goto(`${webOrigin}/clients`);
      await visible(page.getByTestId(`button-edit-${client.id}`));
      await page.getByTestId(`button-edit-${client.id}`).click();
      await visible(page.getByTestId("client-workspace"));
      await page.getByRole("tab", { name: locale === "it" ? /Cronologia/ : /Cronología/ }).click();
      const failure = page.getByTestId(`client-timeline-error-${recoveringOpportunity.id}`);
      await visible(failure);
      assert.ok((await failure.innerText()).includes(
        locale === "it"
          ? `La cronologia di ${recoveringOpportunity.title} non è stata caricata.`
          : `No se pudo cargar el historial de ${recoveringOpportunity.title}.`,
      ));
      await visible(page.getByTestId(`client-timeline-entry-${activity.id}`)
        .getByText(activityTitle, { exact: true }));
      assert.equal(successfulTimelineReads, 1,
        "the successful linked history stays visible while the other history fails");

      const retryResponse = page.waitForResponse((response) =>
        response.url() === failedTimelineUrl && response.request().method() === "GET" && response.status() === 200);
      await page.getByTestId(`button-retry-client-timeline-${recoveringOpportunity.id}`).click();
      await retryResponse;
      await failure.waitFor({ state: "detached" });
      assert.ok(failedAttempts >= 3, "retry sends the previously failed history again");
      assert.equal(successfulTimelineReads, 1,
        "retry fetches only the failed history and does not replace successful data");

      const [successfulTimelineResponse, recoveringTimelineResponse] = await Promise.all([
        page.request.get(`${webOrigin}/api/opportunities/${successfulOpportunity.id}/timeline`),
        page.request.get(failedTimelineUrl),
      ]);
      assert.equal(successfulTimelineResponse.status(), 200);
      assert.equal(recoveringTimelineResponse.status(), 200);
      const timelineEntries = [
        ...await successfulTimelineResponse.json() as Array<{ id: string; occurredAt: string }>,
        ...await recoveringTimelineResponse.json() as Array<{ id: string; occurredAt: string }>,
      ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
      const renderedIds = await page.getByTestId("client-commercial-timeline")
        .locator('[data-testid^="client-timeline-entry-"]')
        .evaluateAll((nodes) => nodes.map((node) =>
          (node as { getAttribute: (name: string) => string | null })
            .getAttribute("data-testid")?.replace("client-timeline-entry-", "")));
      assert.deepEqual(renderedIds, timelineEntries.map((entry) => entry.id),
        "recovered entries join successful histories in newest-first chronological order");
      await page.getByTestId("button-cancel").click();
    } finally {
      await page.unroute(timelineRoute);
    }
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await exerciseLocale("it");
  await exerciseLocale("es");
}

async function exerciseOpportunityCycle(page: Page, webOrigin: string, mark: (step: string) => void) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const suffix = randomUUID();
  const clientTitle = `E2E opportunity client ${suffix}`;
  const opportunityTitle = `E2E opportunity cycle ${suffix}`;
  const nextActionDate = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const setLocale = async (locale: "it" | "es") => {
    const button = page.locator("aside").getByTestId(`button-lang-${locale}`);
    await visible(button);
    if (await button.getAttribute("aria-pressed") !== "true") {
      const saved = page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/settings"
        && response.request().method() === "PUT", { timeout: 15_000 });
      await button.click();
      assert.equal((await saved).status(), 200, `persist ${locale} interface language`);
    }
  };

  mark("create isolated client fixture and open linked opportunity form");
  const clientResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers,
    data: { kind: "client", title: clientTitle, source: "E2E test fixture" },
  });
  assert.equal(clientResponse.status(), 201);
  const client = await clientResponse.json() as { id?: string };
  assert.ok(client.id);

  await setLocale("es");
  await page.goto(`${webOrigin}/opportunities?new=1&clientId=${encodeURIComponent(client.id)}`);
  const editor = page.getByTestId("dialog-edit-opportunity");
  await visible(editor);
  const titleField = editor.locator("input").first();
  await waitForInputValue(titleField, clientTitle);
  assert.ok(await page.getByTestId("select-opportunity-client").innerText().then((text) => text.includes(clientTitle)),
    "Starting from a client preselects that client in the opportunity form");

  mark("show Spanish validation and create the linked opportunity");
  await titleField.fill(opportunityTitle);
  await page.getByTestId("input-opportunity-source").fill("E2E test fixture");
  await page.getByTestId("input-opportunity-next-action-date").fill(nextActionDate);
  const nextActionField = page.getByTestId("input-opportunity-next-action");
  await nextActionField.fill("");
  await page.getByTestId("button-save-opportunity-edit").click();
  const spanishValidation = editor.getByRole("alert");
  await spanishValidation.waitFor({ state: "visible", timeout: 10_000 });
  assert.equal((await spanishValidation.innerText()).trim(),
    "Para una fase activa, indica la siguiente acción.");
  await nextActionField.fill("Review the isolated opportunity");
  const createRequest = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/records"
    && response.request().method() === "POST");
  await page.getByTestId("button-save-opportunity-edit").click();
  const createResponse = await createRequest;
  assert.equal(createResponse.status(), 201);
  const created = await createResponse.json() as { id?: string };
  assert.ok(created.id);
  await editor.waitFor({ state: "hidden" });
  const cardTestId = `card-opportunity-${created.id}`;
  await visible(page.getByTestId(cardTestId));

  const recordsResponse = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  assert.equal(recordsResponse.status(), 200);
  const createdRows = await recordsResponse.json() as Array<{
    id: string; title: string; kind: string; clientId?: string; source?: string;
  }>;
  assert.ok(createdRows.some((record) => record.id === created.id
    && record.kind === "opportunity" && record.title === opportunityTitle
    && record.clientId === client.id && record.source === "E2E test fixture"),
  "The confirmed opportunity is stored with its client link and source");
  const searchResponse = await page.request.get(
    `${webOrigin}/api/records?kind=opportunity&search=${encodeURIComponent(opportunityTitle)}`,
  );
  assert.equal(searchResponse.status(), 200);
  assert.ok((await searchResponse.json() as Array<{ id: string }>).some((record) => record.id === created.id),
    "The authenticated API search finds the opportunity");

  mark("show filter empty states in Spanish and Italian");
  const search = page.getByTestId("input-opportunity-search");
  await search.fill(`no-match-${suffix}`);
  const emptyState = page.getByTestId("state-empty");
  await emptyState.waitFor({ state: "visible", timeout: 10_000 });
  assert.ok((await emptyState.innerText()).includes("Sin resultados con estos filtros"));
  await setLocale("it");
  assert.ok((await emptyState.innerText()).includes("Nessun risultato con questi filtri"));
  await search.fill(opportunityTitle);
  await visible(page.getByTestId(cardTestId));

  mark("edit the opportunity, change its phase, and verify reload persistence");
  await page.getByTestId(cardTestId).getByText(opportunityTitle, { exact: true }).click();
  await visible(editor);
  assert.ok(await page.getByTestId("select-opportunity-client").innerText().then((text) => text.includes(clientTitle)),
    "The linked client remains selected when editing the opportunity");
  const updatedNotes = `Edited in authenticated browser smoke ${suffix}`;
  await page.getByTestId("input-opportunity-notes").fill(updatedNotes);
  const updateRequest = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/records/${created.id}`
    && response.request().method() === "PUT");
  await page.getByTestId("button-save-opportunity-edit").click();
  assert.equal((await updateRequest).status(), 200);
  await editor.waitFor({ state: "hidden" });

  const card = page.getByTestId(cardTestId);
  await card.getByRole("combobox").click();
  await page.getByRole("option", { name: "Qualificata", exact: true }).click();
  await visible(page.getByTestId("dialog-stage-change"));
  const stageRequest = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/records/${created.id}`
    && response.request().method() === "PUT");
  await page.getByTestId("button-stage-only").click();
  assert.equal((await stageRequest).status(), 200);

  await page.reload();
  await visible(page.getByTestId(cardTestId));
  const persistedResponse = await page.request.get(
    `${webOrigin}/api/records?kind=opportunity&search=${encodeURIComponent(opportunityTitle)}`,
  );
  assert.equal(persistedResponse.status(), 200);
  const persistedRows = await persistedResponse.json() as Array<{
    id: string; title: string; clientId?: string; status: string; notes?: string;
  }>;
  assert.ok(persistedRows.some((record) => record.id === created.id
    && record.title === opportunityTitle && record.clientId === client.id
    && record.status === "qualified" && record.notes === updatedNotes),
  "The edited title, notes, phase, and client link survive a reload");
  console.log("PASS: authenticated opportunity creation/edit, client link, phase change, search, reload, and bilingual empty/error states.");
}

async function exerciseOpportunityUnsavedChanges(page: Page, webOrigin: string, mark: (step: string) => void) {
  const suffix = randomUUID();
  const title = `Unsaved opportunity ${suffix}`;
  const opportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
    headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
    data: {
      kind: "opportunity", title, source: "manual", status: "new", estimatedValue: 1200,
      probability: 25, nextAction: "Review opportunity", nextActionDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
      notes: "",
    },
  });
  assert.equal(opportunityResponse.status(), 201);
  const opportunity = await opportunityResponse.json() as { id: string };
  const openOpportunity = async () => {
    await page.goto(`${webOrigin}/opportunities`);
    const card = page.getByTestId(`card-opportunity-${opportunity.id}`);
    await visible(card);
    await card.getByText(title, { exact: true }).click();
    const editor = page.getByTestId("dialog-edit-opportunity");
    await visible(editor);
    return editor;
  };
  const valueInput = () => page.getByTestId("input-opportunity-estimated-value");
  const notesInput = () => page.getByTestId("input-opportunity-notes");
  const confirm = () => page.getByTestId("dialog-discard-opportunity-changes");
  const confirmTitle = () => page.getByRole("heading", { name: "Scartare le modifiche non salvate?" });

  mark("Italian cancel, continue editing, and revert-to-original");
  let editor = await openOpportunity();
  await valueInput().fill("9999");
  await notesInput().fill("Nota temporanea");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await visible(confirm());
  assert.equal(await confirmTitle().count(), 1);
  await page.getByTestId("button-continue-editing").click();
  await editor.waitFor({ state: "visible" });
  assert.equal(await valueInput().inputValue(), "9999");
  assert.equal(await notesInput().inputValue(), "Nota temporanea");
  await page.waitForTimeout(50);
  assert.equal(await page.getByTestId("button-cancel-opportunity-edit").evaluate(
    (element) => element === element.ownerDocument.activeElement,
  ), true, "Continuing returns focus to Cancelar");
  await valueInput().fill("1200");
  await notesInput().fill("");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Restoring all initial values closes without a warning");

  mark("numeric field revert 1200 -> 9999 -> 1200 closes without warning");
  editor = await openOpportunity();
  await valueInput().fill("9999");
  await valueInput().fill("1200");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Reverting the numeric field removes the dirty state for Cancelar");

  mark("equivalent numeric representation and all close paths");
  editor = await openOpportunity();
  await valueInput().fill("1200.0");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Equivalent numeric representations do not trigger a warning");

  await page.locator("aside").getByTestId("button-lang-es").click();
  editor = await openOpportunity();
  await valueInput().fill("9999");
  await valueInput().fill("1200");
  await editor.getByRole("button", { name: "Cerrar" }).click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Reverting the numeric field removes the dirty state for X");

  editor = await openOpportunity();
  await valueInput().fill("9999");
  await valueInput().fill("1200");
  await valueInput().focus();
  await page.keyboard.press("Escape");
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Reverting the numeric field removes the dirty state for Escape");

  editor = await openOpportunity();
  await valueInput().fill("9999");
  await valueInput().fill("1200");
  await page.mouse.click(5, 5);
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Reverting the numeric field removes the dirty state for outside click");

  mark("other field changes remain dirty after numeric revert");
  editor = await openOpportunity();
  await valueInput().fill("9999");
  await valueInput().fill("1200");
  await notesInput().fill("Only this other field remains changed");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await visible(confirm());
  assert.equal(await page.getByRole("heading", { name: "¿Descartar los cambios sin guardar?" }).count(), 1,
    "A remaining change in another field must still ask for confirmation in Spanish");
  await page.getByTestId("button-continue-editing").click();
  assert.equal(await valueInput().inputValue(), "1200");
  assert.equal(await notesInput().inputValue(), "Only this other field remains changed");
  await notesInput().fill("");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "Restoring the other field removes the dirty state");

  mark("Escape handling, nested confirmation, and open selector");
  await page.locator("aside").getByTestId("button-lang-it").click();
  editor = await openOpportunity();
  const selects = editor.getByRole("combobox");
  await selects.nth(1).click();
  const phaseMenu = page.getByRole("listbox");
  await visible(phaseMenu);
  await page.keyboard.press("Escape");
  await phaseMenu.waitFor({ state: "hidden" });
  assert.equal(await editor.isVisible(), true, "Escape closes the phase selector, not the editor");
  assert.equal(await confirm().count(), 0, "An open selector does not trigger the unsaved warning");
  await notesInput().fill("Escape note");
  await notesInput().focus();
  mark("Escape from edited dialog opens confirmation");
  await page.keyboard.press("Escape");
  await visible(confirm());
  assert.equal(await editor.isVisible(), true, "The editor remains open behind its confirmation");
  mark("Escape in confirmation closes only the confirmation");
  await page.keyboard.press("Escape");
  await confirm().waitFor({ state: "hidden" });
  assert.equal(await editor.isVisible(), true, "Escape in the confirmation does not close both dialogs");
  assert.equal(await notesInput().inputValue(), "Escape note");
  await page.waitForTimeout(50);
  assert.equal(await notesInput().evaluate((element) => element === element.ownerDocument.activeElement), true,
    "Continuing with Escape restores focus to the edited field");
  // Open the warning explicitly and discard; no server write is made.
  mark("discard after keyboard continuation");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await visible(confirm());
  await page.getByTestId("button-discard-opportunity-changes").click();
  await editor.waitFor({ state: "hidden" });

  mark("Spanish X/outside confirmation and responsive modal");
  const languageSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT" && response.ok());
  await page.locator("aside").getByTestId("button-lang-es").click();
  await languageSave;
  await page.setViewportSize({ width: 390, height: 844 });
  editor = await openOpportunity();
  await valueInput().fill("9999");
  const closeButton = editor.getByRole("button", { name: "Cerrar" });
  await closeButton.click();
  await visible(confirm());
  assert.equal(await page.getByRole("heading", { name: "¿Descartar los cambios sin guardar?" }).count(), 1);
  assert.equal(await page.getByTestId("button-continue-editing").innerText(), "Seguir editando");
  assert.equal(await page.getByTestId("button-discard-opportunity-changes").innerText(), "Descartar cambios");
  await page.waitForTimeout(300);
  const confirmationBox = await confirm().boundingBox();
  assert.ok(confirmationBox && confirmationBox.x >= 0 && confirmationBox.y >= 0
    && confirmationBox.x + confirmationBox.width <= 390
    && confirmationBox.y + confirmationBox.height <= 844,
  `The Spanish confirmation fits the mobile viewport: ${JSON.stringify(confirmationBox)}`);
  await page.getByTestId("button-continue-editing").click();
  assert.equal(await valueInput().inputValue(), "9999");
  await page.waitForTimeout(50);
  assert.equal(await closeButton.evaluate((element) => element === element.ownerDocument.activeElement), true,
    "Continuing after X restores focus to the close control");
  await page.mouse.click(5, 5);
  await visible(confirm());
  await page.getByTestId("button-discard-opportunity-changes").click();
  await editor.waitFor({ state: "hidden" });

  mark("save errors preserve edits; successful save clears dirty state");
  editor = await openOpportunity();
  await valueInput().fill("9999");
  const updateUrl = `${webOrigin}/api/records/${opportunity.id}`;
  let failOnce = true;
  await page.route(updateUrl, async (route) => {
    if (route.request().method() === "PUT" && failOnce) {
      failOnce = false;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "TEMPORARY_FAILURE" }) });
      return;
    }
    await route.continue();
  });
  const failedSave = page.waitForResponse((response) =>
    response.url() === updateUrl && response.request().method() === "PUT");
  await page.getByTestId("button-save-opportunity-edit").click();
  assert.equal((await failedSave).status(), 503);
  await visible(page.getByRole("alert"));
  assert.equal(await valueInput().inputValue(), "9999");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await visible(confirm());
  await page.getByTestId("button-continue-editing").click();
  assert.equal(await valueInput().inputValue(), "9999");
  const successfulSave = page.waitForResponse((response) =>
    response.url() === updateUrl && response.request().method() === "PUT");
  await page.getByTestId("button-save-opportunity-edit").click();
  assert.equal((await successfulSave).status(), 200);
  await editor.waitFor({ state: "hidden" });
  await page.unroute(updateUrl);
  const recordsResponse = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  assert.equal(recordsResponse.status(), 200);
  const records = await recordsResponse.json() as Array<{ id: string; estimatedValue?: number }>;
  assert.equal(records.find((record) => record.id === opportunity.id)?.estimatedValue, 9999);
  editor = await openOpportunity();
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(await confirm().count(), 0, "A successful save resets the initial value baseline");

  mark("opportunity detail timeline and empty document list responses");
  const headers = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const activityTitle = `Persistent detail activity ${suffix}`;
  const activityResponse = await page.request.post(
    `${webOrigin}/api/opportunities/${opportunity.id}/activities`,
    {
      headers,
      data: {
        type: "follow_up",
        title: activityTitle,
        description: "Isolated detail-read fixture",
        dueDate: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
        priority: "normal",
      },
    },
  );
  assert.equal(activityResponse.status(), 201);
  const timelineUrl = `${webOrigin}/api/opportunities/${opportunity.id}/timeline`;
  const documentsUrl = `${webOrigin}/api/documents?opportunityId=${encodeURIComponent(opportunity.id)}`;
  const initialTimeline = await page.request.get(timelineUrl);
  assert.equal(initialTimeline.status(), 200, "the authenticated timeline endpoint responds successfully");
  assert.ok((await initialTimeline.json() as Array<{ title?: string }>).some((entry) => entry.title === activityTitle));
  const initialDocuments = await page.request.get(documentsUrl);
  assert.equal(initialDocuments.status(), 200, "the authenticated document endpoint responds successfully");
  assert.deepEqual(await initialDocuments.json(), [], "an opportunity with no files returns an empty list");

  mark("timeline and document retry recover from transient read failures");
  let timelineAttempts = 0;
  let documentAttempts = 0;
  await page.route(/\/api\/opportunities\/[^/]+\/timeline$/, async (route) => {
    timelineAttempts += 1;
    if (timelineAttempts <= 2) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "x-request-id": "qa-timeline-503-1" },
        body: JSON.stringify({ error: "TEMPORARY_FAILURE", detail: "PRIVATE_RESPONSE_BODY_MUST_NOT_RENDER" }),
      });
      return;
    }
    await route.continue();
  });
  await page.route(new RegExp(`/api/documents\\?opportunityId=${opportunity.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:&|$)`), async (route) => {
    documentAttempts += 1;
    if (documentAttempts <= 2) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "x-request-id": "qa-documents-503-1" },
        body: JSON.stringify({ error: "TEMPORARY_FAILURE", detail: "PRIVATE_RESPONSE_BODY_MUST_NOT_RENDER" }),
      });
      return;
    }
    await route.continue();
  });
  await page.reload();
  editor = await openOpportunity();
  const timelineSection = page.getByTestId(`timeline-opportunity-${opportunity.id}`);
  const documentsSection = page.getByTestId(`attachments-opportunity-${opportunity.id}`);
  await page.waitForTimeout(300);
  assert.ok(timelineAttempts >= 1, "opening the opportunity issues an authenticated timeline request");
  assert.ok(documentAttempts >= 1, "opening the opportunity issues an authenticated document-list request");
  await visible(timelineSection.getByText("No se pudo cargar la cronología.", { exact: true }));
  await visible(documentsSection.getByText("No se pudieron cargar los archivos.", { exact: true }));
  const timelineDiagnostic = timelineSection.getByTestId("request-diagnostic");
  await timelineDiagnostic.locator("summary").click();
  await visible(timelineDiagnostic.getByText("HTTP 503 · Código: TEMPORARY_FAILURE"));
  await visible(timelineDiagnostic.getByText("Referencia: qa-timeline-503-1"));
  assert.ok((await timelineDiagnostic.innerText()).includes("/api/opportunities/{id}/timeline"));
  assert.ok(!(await timelineDiagnostic.innerText()).includes("PRIVATE_RESPONSE_BODY_MUST_NOT_RENDER"));
  const documentsDiagnostic = documentsSection.getByTestId("request-diagnostic");
  await documentsDiagnostic.locator("summary").click();
  await visible(documentsDiagnostic.getByText("HTTP 503 · Código: TEMPORARY_FAILURE"));
  await visible(documentsDiagnostic.getByText("Referencia: qa-documents-503-1"));
  assert.ok((await documentsDiagnostic.innerText()).includes("/api/documents?opportunityId={id}"));
  assert.ok(!(await documentsDiagnostic.innerText()).includes("PRIVATE_RESPONSE_BODY_MUST_NOT_RENDER"));
  const timelineRetry = page.waitForResponse((response) =>
    response.url() === timelineUrl && response.status() === 200);
  await timelineSection.getByTestId("button-retry").click();
  await timelineRetry;
  await visible(timelineSection.getByText(activityTitle, { exact: true }));
  const documentsRetry = page.waitForResponse((response) =>
    response.url() === documentsUrl && response.status() === 200);
  await documentsSection.getByTestId("button-retry").click();
  await documentsRetry;
  await visible(documentsSection.getByText("No hay archivos vinculados.", { exact: true }));
  await page.unroute(/\/api\/opportunities\/[^/]+\/timeline$/);
  await page.unroute(new RegExp(`/api/documents\\?opportunityId=${opportunity.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:&|$)`));

  mark("document appears, deletes, and remains empty after reopen and reload");
  const uploadedName = `qa-opportunity-${suffix}.png`;
  const imageBuffer = Buffer.from(base64Png, "base64");
  const uploadResponse = await page.request.post(`${webOrigin}/api/documents`, {
    headers,
    data: {
      fileName: uploadedName,
      fileSize: imageBuffer.length,
      entityKind: "opportunity",
      entityId: opportunity.id,
      category: "image",
      documentDate: new Date().toISOString().slice(0, 10),
      description: "Isolated opportunity detail attachment",
    },
  });
  assert.equal(uploadResponse.status(), 201);
  const uploadGrant = await uploadResponse.json() as { id: string; uploadUrl: string; contentType: string };
  const storageUpload = await page.request.put(new URL(uploadGrant.uploadUrl, webOrigin).toString(), {
    headers: { "content-type": uploadGrant.contentType },
    data: imageBuffer,
  });
  assert.equal(storageUpload.status(), 204);
  const finalizeUpload = await page.request.post(`${webOrigin}/api/documents/${uploadGrant.id}/finalize`, { headers });
  assert.equal(finalizeUpload.status(), 200);
  const listedDocuments = await page.request.get(documentsUrl);
  assert.equal(listedDocuments.status(), 200);
  const uploadedDocument = (await listedDocuments.json() as Array<{ id: string; fileName: string }>).find(
    (document) => document.fileName === uploadedName,
  );
  assert.ok(uploadedDocument?.id, "the uploaded attachment is linked to the isolated opportunity");

  await page.goto(`${webOrigin}/opportunities`);
  await visible(page.getByTestId(`card-opportunity-${opportunity.id}`));
  await page.getByTestId(`card-opportunity-${opportunity.id}`).getByText(title, { exact: true }).click();
  editor = page.getByTestId("dialog-edit-opportunity");
  await visible(editor);
  await visible(page.getByTestId(`timeline-opportunity-${opportunity.id}`).getByText(activityTitle, { exact: true }));
  const attachmentCard = page.getByTestId(`document-${uploadedDocument.id}`);
  await visible(attachmentCard);
  await attachmentCard.getByRole("button", { name: "Eliminar archivo" }).click();
  const deleteConfirmation = page.getByRole("alertdialog");
  await visible(deleteConfirmation);
  const deletedDocument = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/documents/${uploadedDocument.id}`
    && response.request().method() === "DELETE");
  await deleteConfirmation.getByRole("button", { name: "Eliminar", exact: true }).click();
  assert.equal((await deletedDocument).status(), 204);
  await attachmentCard.waitFor({ state: "detached" });
  await visible(page.getByTestId(`attachments-opportunity-${opportunity.id}`).getByText(
    "No hay archivos vinculados.",
    { exact: true },
  ));
  await page.reload();
  await visible(page.getByTestId(`card-opportunity-${opportunity.id}`));
  await page.getByTestId(`card-opportunity-${opportunity.id}`).getByText(title, { exact: true }).click();
  editor = page.getByTestId("dialog-edit-opportunity");
  await visible(editor);
  await visible(page.getByTestId(`timeline-opportunity-${opportunity.id}`).getByText(activityTitle, { exact: true }));
  await visible(page.getByTestId(`attachments-opportunity-${opportunity.id}`).getByText(
    "No hay archivos vinculados.",
    { exact: true },
  ));
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await editor.waitFor({ state: "hidden" });

  mark("Spanish opportunity detail retry, empty state, and discard confirmation");
  await page.reload();
  await visible(page.getByTestId(`card-opportunity-${opportunity.id}`));
  await page.getByTestId(`card-opportunity-${opportunity.id}`).getByText(title, { exact: true }).click();
  editor = page.getByTestId("dialog-edit-opportunity");
  await visible(editor);
  await visible(page.getByTestId(`timeline-opportunity-${opportunity.id}`).getByText(activityTitle, { exact: true }));
  await visible(page.getByTestId(`attachments-opportunity-${opportunity.id}`).getByText(
    "No hay archivos vinculados.",
    { exact: true },
  ));
  await page.getByTestId("input-opportunity-estimated-value").fill("7777");
  await page.getByTestId("button-cancel-opportunity-edit").click();
  await visible(page.getByTestId("dialog-discard-opportunity-changes"));
  assert.equal(await page.getByRole("heading", { name: "¿Descartar los cambios sin guardar?" }).count(), 1);
  await page.getByTestId("button-discard-opportunity-changes").click();
  await editor.waitFor({ state: "hidden" });
  console.log("PASS: isolated opportunity detail reads, explicit retries, populated timeline, attachment present/deleted/empty after reload, IT/ES, and discard confirmation.");
  console.log("PASS: edit discard guard for cancel/X/Escape/outside, IT/ES, focus restoration, selector Escape, save failure, and post-save clean state.");
}

async function exerciseQuickActionCreateFlows(page: Page, webOrigin: string, mark: (step: string) => void) {
  const suffix = randomUUID();
  const leadName = `E2E quick lead ${suffix}`;
  const companyName = `E2E quick company ${suffix}`;
  const email = `quick-${suffix}@example.test`;
  const originalMessage = "Test-only request for an AI workflow.";

  mark("create lead from quick action and guard against double click");
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await openQuickAction(page, "lead");
  await page.getByTestId("quick-lead-name").fill(leadName);
  await page.getByTestId("quick-lead-company").fill(companyName);
  await page.getByTestId("quick-lead-email").fill(email);
  await page.getByTestId("quick-lead-message").fill(originalMessage);
  const leadResponsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/lead-inbox"
    && response.request().method() === "POST"
    && (response.request().postData() ?? "").includes(email));
  await page.getByTestId("quick-save-lead").evaluate((element) => {
    const button = element as unknown as { click: () => void };
    button.click();
    button.click();
  });
  const leadResponse = await leadResponsePromise;
  assert.equal(leadResponse.status(), 201, "quick lead creation should succeed once");
  const leadResult = await leadResponse.json() as {
    lead?: { id?: string; name?: string; companyName?: string | null; email?: string | null; originalMessage?: string };
    duplicate?: boolean;
  };
  assert.equal(leadResult.duplicate, false);
  assert.equal(leadResult.lead?.name, leadName);
  assert.equal(leadResult.lead?.companyName, companyName);
  assert.equal(leadResult.lead?.email, email);
  assert.equal(leadResult.lead?.originalMessage, originalMessage);
  assert.ok(leadResult.lead?.id);
  await visible(page.getByTestId("quick-next-lead-opportunity"));
  const savedLeads = await page.request.get(`${webOrigin}/api/lead-inbox`);
  assert.equal(savedLeads.status(), 200);
  const leadRows = await savedLeads.json() as Array<{ id: string; email?: string | null }>;
  assert.equal(leadRows.filter((row) => row.email === email).length, 1, "double click must leave one lead");

  mark("review prefilled lead conversion and confirm linked opportunity");
  await page.getByTestId("quick-next-lead-opportunity").click();
  await waitForInputValue(page.getByTestId("quick-opportunity-title"), companyName);
  await waitForInputValue(page.getByTestId("quick-opportunity-contact"), leadName);
  await waitForInputValue(page.getByTestId("quick-opportunity-need"), originalMessage);
  const conversionResponsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/lead-inbox/${leadResult.lead!.id}/convert`
    && response.request().method() === "POST");
  await page.getByTestId("quick-save-opportunity").click();
  const conversionResponse = await conversionResponsePromise;
  assert.equal(conversionResponse.status(), 200);
  const conversion = await conversionResponse.json() as {
    lead?: { clientId?: string | null; opportunityId?: string | null };
    client?: { id?: string };
    opportunity?: { id?: string; clientId?: string | null; title?: string };
  };
  assert.ok(conversion.client?.id);
  assert.ok(conversion.opportunity?.id);
  assert.equal(conversion.opportunity?.title, companyName);
  assert.equal(conversion.opportunity?.clientId, conversion.client?.id);
  assert.equal(conversion.lead?.clientId, conversion.client?.id);
  assert.equal(conversion.lead?.opportunityId, conversion.opportunity?.id);
  const convertedOpportunityId = conversion.opportunity!.id!;
  await waitForPathname(page, "/opportunities");

  mark("create opportunity through quick action");
  const opportunityTitle = `E2E quick opportunity ${suffix}`;
  const nextActionDate = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await openQuickAction(page, "opportunity");
  await page.getByTestId("quick-opportunity-title").fill(opportunityTitle);
  await page.getByTestId("quick-opportunity-need").fill("Test-only qualification");
  await page.getByTestId("quick-opportunity-next-action").fill("Test-only follow-up");
  await page.getByTestId("quick-opportunity-next-date").fill(nextActionDate);
  const opportunityResponsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/records"
    && response.request().method() === "POST"
    && (response.request().postData() ?? "").includes(opportunityTitle));
  await page.getByTestId("quick-save-opportunity").evaluate((element) => {
    const button = element as unknown as { click: () => void };
    button.click();
    button.click();
  });
  const opportunityResponse = await opportunityResponsePromise;
  assert.equal(opportunityResponse.status(), 201);
  const opportunity = await opportunityResponse.json() as { id?: string; kind?: string; title?: string };
  assert.ok(opportunity.id);
  assert.equal(opportunity.kind, "opportunity");
  assert.equal(opportunity.title, opportunityTitle);
  const savedOpportunities = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
  assert.equal(savedOpportunities.status(), 200);
  assert.equal(
    (await savedOpportunities.json() as Array<{ title: string }>).filter((record) => record.title === opportunityTitle).length,
    1,
    "repeated opportunity submits must leave one record",
  );
  await waitForPathname(page, "/opportunities");

  mark("create linked activity through quick action");
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await openQuickAction(page, "activity");
  const opportunitySelect = page.getByTestId("quick-activity-opportunity");
  await opportunitySelect.selectOption(convertedOpportunityId);
  const activityTitle = `E2E quick activity ${suffix}`;
  await page.getByTestId("quick-activity-title").fill(activityTitle);
  await page.getByTestId("quick-activity-date").fill(nextActionDate);
  const activityResponsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/opportunities/${convertedOpportunityId}/activities`
    && response.request().method() === "POST");
  await page.getByTestId("quick-save-activity").evaluate((element) => {
    const button = element as unknown as { click: () => void };
    button.click();
    button.click();
  });
  const activityResponse = await activityResponsePromise;
  assert.equal(activityResponse.status(), 201);
  const activity = await activityResponse.json() as { id?: string; title?: string; opportunityId?: string };
  assert.ok(activity.id);
  assert.equal(activity.title, activityTitle);
  assert.equal(activity.opportunityId, convertedOpportunityId);
  const activitiesResponse = await page.request.get(`${webOrigin}/api/activities`);
  assert.equal(activitiesResponse.status(), 200);
  assert.equal(
    (await activitiesResponse.json() as Array<{ title: string }>).filter((item) => item.title === activityTitle).length,
    1,
    "repeated activity submits must leave one record",
  );
  await waitForPathname(page, "/activities");

  mark("create prompt through quick action with one controlled retry");
  const promptTitle = `E2E quick prompt ${suffix}`;
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await openQuickAction(page, "prompt");
  await page.getByTestId("quick-prompt-title").fill(promptTitle);
  let transientFailureSent = false;
  await page.route("**/api/records", async (route) => {
    const request = route.request();
    if (!transientFailureSent && request.method() === "POST"
      && (request.postData() ?? "").includes(promptTitle)) {
      transientFailureSent = true;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "TEMPORARY_UNAVAILABLE" }),
      });
      return;
    }
    await route.continue();
  });
  try {
    const failedSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/records"
      && response.request().method() === "POST"
      && (response.request().postData() ?? "").includes(promptTitle));
    await page.getByTestId("quick-save-prompt").click();
    assert.equal((await failedSave).status(), 503);
    await visible(page.getByTestId("quick-action-retry"));
    await visible(page.getByTestId("quick-action-error").getByText("Non è stato possibile creare il prompt.", { exact: true }));
    assert.equal(await page.getByTestId("quick-prompt-title").inputValue(), promptTitle);
    const retriedSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/records"
      && response.request().method() === "POST"
      && (response.request().postData() ?? "").includes(promptTitle));
    await page.getByTestId("quick-action-retry").evaluate((element) => {
      const button = element as unknown as { click: () => void };
      button.click();
      button.click();
    });
    const promptResponse = await retriedSave;
    assert.equal(promptResponse.status(), 201);
    const prompt = await promptResponse.json() as { id?: string; kind?: string; title?: string };
    assert.ok(prompt.id);
    assert.equal(prompt.kind, "prompt");
    assert.equal(prompt.title, promptTitle);
    assert.equal(transientFailureSent, true);
    const savedPrompts = await page.request.get(`${webOrigin}/api/records?kind=prompt`);
    assert.equal(savedPrompts.status(), 200);
    assert.equal(
      (await savedPrompts.json() as Array<{ title: string }>).filter((record) => record.title === promptTitle).length,
      1,
      "repeated prompt retries must leave one record",
    );
    await waitForPathname(page, "/prompts");
  } finally {
    await page.unroute("**/api/records");
  }

  mark("show Spanish quick-action server error without losing the draft");
  const spanishSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.locator("aside").getByTestId("button-lang-es").click();
  await spanishSave;
  const spanishPromptTitle = `E2E quick prompt error ${suffix}`;
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await openQuickAction(page, "prompt");
  await page.getByTestId("quick-prompt-title").fill(spanishPromptTitle);
  let spanishFailureSent = false;
  const promptCreateRoute = async (route: Route) => {
    if (!spanishFailureSent && route.request().method() === "POST"
      && (route.request().postData() ?? "").includes(spanishPromptTitle)) {
      spanishFailureSent = true;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "TEMPORARY_UNAVAILABLE" }),
      });
      return;
    }
    await route.continue();
  };
  await page.route("**/api/records", promptCreateRoute);
  try {
    const failedSpanishSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/records"
      && response.request().method() === "POST"
      && (response.request().postData() ?? "").includes(spanishPromptTitle));
    await page.getByTestId("quick-save-prompt").click();
    assert.equal((await failedSpanishSave).status(), 503);
    await visible(page.getByTestId("quick-action-error").getByText("No se pudo crear el prompt.", { exact: true }));
    assert.equal(await page.getByTestId("quick-prompt-title").inputValue(), spanishPromptTitle,
      "a failed Spanish save preserves the user's prompt draft");
  } finally {
    await page.unroute("**/api/records", promptCreateRoute);
  }
  assert.equal(spanishFailureSent, true);
  await closeQuickAction(page);
  const italianSave = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT"
    && response.ok(), { timeout: 15_000 });
  await page.locator("aside").getByTestId("button-lang-it").click();
  await italianSave;

  return { convertedOpportunityId, opportunityId: opportunity.id };
}

async function chooseOption(page: Page, testId: string, optionValue: string, optionLabel: string) {
  const control = page.getByTestId(testId);
  const tagName = await control.evaluate((element) => element.tagName.toLowerCase());
  if (tagName === "select") {
    await control.selectOption(optionValue);
  } else {
    await control.click();
    await page.getByRole("option", { name: optionLabel, exact: true }).click();
  }
}

async function testUpload(
  page: Page,
  webOrigin: string,
  opportunityId: string,
  opportunityTitle: string,
  mark: (step: string) => void,
) {
  mark("open global document-upload modal");
  await gotoAppPage(page, `${webOrigin}/dashboard`);
  await visible(page.getByTestId("global-quick-create"));
  await openQuickAction(page, "document");
  const uploadDialog = page.getByTestId("dialog-document-upload");
  const fileInput = uploadDialog.getByTestId("input-document-file");
  const waitForUploadControls = async (stage: string) => {
    await uploadDialog.waitFor({ state: "visible", timeout: 30_000 });
    await fileInput.waitFor({ state: "visible", timeout: 30_000 });
    assert.equal(await fileInput.isDisabled(), false, `document file input remains enabled after ${stage}`);
  };
  assert.equal(
    await fileInput.evaluate((element) => element.matches(":focus")),
    true,
    "opening the upload modal focuses the file field",
  );

  mark("link document to opportunity");
  await chooseOption(page, "select-document-entity-kind", "opportunity", "Opportunità");
  await waitForUploadControls("choosing the record type");
  await chooseOption(page, "select-document-entity", opportunityId, opportunityTitle);
  await waitForUploadControls("choosing the linked opportunity");
  await chooseOption(page, "select-document-category", "invoice", "Fattura");
  await waitForUploadControls("choosing the category");
  const documentDate = new Date().toISOString().slice(0, 10);
  const description = "Private archive retry fixture";
  await page.getByTestId("input-document-date").fill(documentDate);
  await page.getByTestId("input-document-description").fill(description);
  await waitForUploadControls("entering document details");
  const imageBytes = Buffer.concat([
    Buffer.from(base64Png, "base64"),
    Buffer.alloc(4 * 1024 * 1024),
  ]);

  mark("show recoverable unsupported-format and size errors");
  await fileInput.setInputFiles({
    name: "qa-unsupported.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a supported archive format"),
  });
  const uploadButton = uploadDialog.getByRole("button", { name: /Carica documento|Subir documento/ });
  await uploadButton.click();
  const uploadError = page.getByTestId("document-upload-error");
  await uploadError.getByText(
    "Formato file non supportato. Scegli PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV.",
    { exact: true },
  ).waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("input-document-date").inputValue(), documentDate);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  assert.equal(await page.getByTestId("select-document-category").innerText(), "Fattura");

  await fileInput.setInputFiles({
    name: "qa-oversized.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(20 * 1024 * 1024 + 1, 0),
  });
  await uploadButton.click();
  await uploadError.getByText("Il file non può superare 20 MB.", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);

  const requestHeaders = { origin: webOrigin, "sec-fetch-site": "same-origin" };
  const rejectedBySizeLimit = await page.request.post(`${webOrigin}/api/documents`, {
    headers: requestHeaders,
    data: {
      fileName: "qa-server-oversized.png",
      fileSize: 20 * 1024 * 1024 + 1,
      entityKind: "opportunity",
      entityId: opportunityId,
      category: "invoice",
      documentDate,
    },
  });
  assert.equal(rejectedBySizeLimit.status(), 413, "the server enforces the 20 MB limit independently");
  assert.equal((await rejectedBySizeLimit.json() as { error?: string }).error, "FILE_TOO_LARGE");

  mark("retain upload context after an interrupted transfer");
  await fileInput.setInputFiles({ name: "qa-smoke.png", mimeType: "image/png", buffer: imageBytes });

  let transferAttempts = 0;
  let releaseTransfer: (() => void) | undefined;
  let uploadRouteReachedResolve: (() => void) | undefined;
  const uploadRouteReached = new Promise<void>((resolve) => { uploadRouteReachedResolve = resolve; });
  await page.route("**/api/__e2e/storage/**", async (route) => {
    transferAttempts += 1;
    if (transferAttempts === 1) {
      await route.abort("connectionreset");
      return;
    }
    uploadRouteReachedResolve?.();
    await new Promise<void>((resolve) => { releaseTransfer = resolve; });
    await route.continue();
  });
  const interruptedGrantResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/documents"
    && response.request().method() === "POST", { timeout: 15_000 });
  let cleanupAttempts = 0;
  await page.route("**/api/documents/*", async (route) => {
    if (route.request().method() === "DELETE" && cleanupAttempts++ === 0) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "DOCUMENT_STORAGE_UNAVAILABLE" }),
      });
      return;
    }
    await route.continue();
  });

  let verificationAttempts = 0;
  let releaseVerification: (() => void) | undefined;
  let verificationRouteReachedResolve: (() => void) | undefined;
  const verificationRouteReached = new Promise<void>((resolve) => { verificationRouteReachedResolve = resolve; });
  await page.route("**/api/documents/*/finalize", async (route) => {
    verificationAttempts += 1;
    if (verificationAttempts === 1) {
      verificationRouteReachedResolve?.();
      await new Promise<void>((resolve) => { releaseVerification = resolve; });
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "DOCUMENT_STORAGE_UNAVAILABLE" }),
      });
      return;
    }
    await route.continue();
  });

  await uploadButton.click();
  const interruptedGrant = await (await interruptedGrantResponse).json() as { id: string };
  await uploadError.getByText(
    "Archivio file non disponibile. Riprova più tardi.",
    { exact: true },
  ).waitFor({ state: "visible" });
  await page.getByText(
    "Caricamento interrotto. Nessun allegato è stato salvato; rimuovi il file temporaneo prima di riprovare.",
    { exact: true },
  ).waitFor({ state: "visible" });
  assert.match(await fileInput.inputValue(), /qa-smoke\.png$/);
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("input-document-date").inputValue(), documentDate);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  assert.equal(await page.getByTestId("select-document-category").innerText(), "Fattura");

  mark("retry cleanup after an interrupted transfer leaves a temporary record");
  await uploadDialog.getByRole("button", { name: "Elimina caricamento", exact: true }).click();
  await visible(page.getByRole("alertdialog"));
  const cleanupRetryResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/documents/${interruptedGrant.id}`
    && response.request().method() === "DELETE", { timeout: 15_000 });
  await page.getByTestId("button-confirm-ok").click();
  assert.equal((await cleanupRetryResponse).status(), 204, "retrying cleanup removes the temporary row");
  assert.equal((await page.request.get(`${webOrigin}/api/documents/${interruptedGrant.id}/file`)).status(), 404,
    "retrying cleanup removes any partially uploaded object");
  await page.unroute("**/api/documents/*");
  await chooseOption(page, "select-document-category", "invoice", "Fattura");
  await page.getByTestId("input-document-date").fill(documentDate);
  await page.getByTestId("input-document-description").fill(description);
  await fileInput.setInputFiles({ name: "qa-smoke.png", mimeType: "image/png", buffer: imageBytes });

  mark("reopen the upload and switch to Spanish without losing retry data");
  await closeQuickAction(page);
  const spanishRetryLanguageButton = page.locator("aside").getByTestId("button-lang-es");
  if (await spanishRetryLanguageButton.getAttribute("aria-pressed") !== "true") {
    const spanishLanguageSaved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT", { timeout: 15_000 });
    await spanishRetryLanguageButton.click();
    assert.equal((await spanishLanguageSaved).status(), 200, "Spanish is saved before retrying the upload");
  }
  await openQuickAction(page, "document");
  await visible(fileInput);
  await page.getByText("qa-smoke.png · 4.00 MB", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("input-document-date").inputValue(), documentDate);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  assert.equal(await page.getByTestId("select-document-category").innerText(), "Factura");
  assert.equal(await fileInput.evaluate((element) => element === element.ownerDocument.activeElement),
    true, "reopening the upload restores focus to its file field");

  mark("show transfer progress and recover from a temporary storage error");
  await page.setViewportSize({ width: 390, height: 760 });
  await page.evaluate(() => {
    const runtime = globalThis as unknown as {
      XMLHttpRequest: { prototype: { send: (...args: unknown[]) => unknown } };
      ProgressEvent: new (type: string, init: {
        lengthComputable: boolean;
        loaded: number;
        total: number;
      }) => unknown;
    };
    const prototype = runtime.XMLHttpRequest.prototype;
    const send = prototype.send;
    prototype.send = function (this: unknown, body?: unknown) {
      const request = this as {
        upload: {
          onprogress: unknown;
          dispatchEvent: (event: unknown) => boolean;
        };
      };
      if (request.upload.onprogress) {
        setTimeout(() => {
          request.upload.dispatchEvent(new runtime.ProgressEvent("progress", {
            lengthComputable: false,
            loaded: 1024,
            total: 0,
          }));
        }, 0);
      }
      return send.call(this, body);
    };
  });
  await uploadButton.click();
  await waitForSmokeSignal(uploadRouteReached, "The retried private-storage request");
  const progressBar = uploadDialog.getByRole("progressbar");
  await progressBar.waitFor({ state: "visible" });
  assert.equal(await progressBar.getAttribute("aria-label"), "Progreso de carga");
  assert.equal(await progressBar.getAttribute("data-state"), "indeterminate",
    "a progress event without a computable total renders an indeterminate bar");
  assert.equal(await progressBar.getAttribute("aria-valuenow"), null,
    "an unknown transfer total does not expose a misleading percentage");
  await uploadDialog.getByText("Carga en curso…", { exact: true }).waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const tab = (globalThis as unknown as { document: { querySelector: (selector: string) => { disabled?: boolean } | null } })
      .document.querySelector('[data-testid="quick-tab-lead"]');
    return tab?.disabled === true;
  });
  await page.keyboard.press("Control+j");
  await page.evaluate(() => {
    const runtime = globalThis as unknown as {
      window: { dispatchEvent: (event: unknown) => boolean };
      CustomEvent: new (type: string, init: { detail: string }) => unknown;
    };
    runtime.window.dispatchEvent(new runtime.CustomEvent("nextform:quick-action", { detail: "prompt" }));
  });
  assert.equal(await page.getByTestId("quick-tab-document").getAttribute("aria-pressed"), "true",
    "keyboard shortcuts and external open events cannot switch actions during upload");
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description,
    "the upload keeps its description after attempted action changes");
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle,
    "the upload keeps its selected record after attempted action changes");
  releaseTransfer?.();
  await waitForSmokeSignal(verificationRouteReached, "The retried document-verification request");
  await page.waitForFunction(() => {
    const progress = (globalThis as unknown as { document: { querySelector: (selector: string) => { getAttribute: (name: string) => string | null } | null } })
      .document.querySelector('[role="progressbar"]');
    return progress?.getAttribute("aria-label") === "Verificación del archivo";
  });
  await uploadDialog.getByText("Verificando y guardando el archivo…", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await progressBar.getAttribute("aria-valuenow"), "100",
    "the transfer progress reaches 100% before verification completes");
  releaseVerification?.();
  await uploadError.getByText(
    "El archivo no está disponible. Inténtalo más tarde.",
    { exact: true },
  ).waitFor({ state: "visible" });
  await uploadDialog.getByText(
    "Archivo cargado. Completa la verificación antes de guardarlo.",
    { exact: true },
  ).waitFor({ state: "visible" });
  assert.equal(await progressBar.getAttribute("aria-label"), "Progreso de carga",
    "after a failed check, the completed transfer is clearly distinguished from active verification");
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("input-document-date").inputValue(), documentDate);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  assert.equal(await page.getByTestId("select-document-category").innerText(), "Factura");
  assert.equal(await page.getByTestId("quick-tab-lead").isEnabled(), true,
    "quick actions unlock after verification settles even when an upload can be retried");
  await assertQuickActionFitsViewport(page, "document");

  mark("switch actions and reopen quick-create after verification fails");
  const activeUploadDialog = page.getByTestId("dialog-document-upload");
  await activeUploadDialog.getByRole("button", { name: /Chiudi|Cerrar/ }).click();
  await activeUploadDialog.waitFor({ state: "hidden" });
  await page.getByTestId("quick-tab-lead").click();
  await visible(page.getByTestId("quick-form-lead"));
  await page.getByTestId("quick-tab-document").click();
  await visible(uploadDialog);
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description,
    "switching actions preserves upload metadata and pending verification");
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  const retryVerificationButton = uploadDialog.getByRole("button", { name: /Riprova verifica|Reintentar verificación/ });
  assert.equal(await retryVerificationButton.evaluate((element) => element === element.ownerDocument.activeElement),
    true, "returning to a pending upload focuses the available verification retry");
  await closeQuickAction(page);
  await page.waitForFunction(() => {
    const active = (globalThis as unknown as {
      document: { activeElement: unknown; querySelector: (selector: string) => unknown };
    }).document;
    return active.activeElement === active.querySelector('[data-testid="global-quick-action-document"]');
  });
  await openQuickAction(page, "document");
  await visible(fileInput);
  assert.equal(await page.getByTestId("input-document-description").inputValue(), description);
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);
  assert.equal(await retryVerificationButton.evaluate((element) => element === element.ownerDocument.activeElement),
    true, "reopening a pending upload focuses its available verification retry");

  await uploadDialog.getByRole("button", { name: /Riprova verifica|Reintentar verificación/ }).click();
  await waitForPathname(page, "/documents");
  await page.setViewportSize({ width: 1440, height: 720 });
  const italianRetryLanguageButton = page.locator("aside").getByTestId("button-lang-it");
  const italianLanguageSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/settings"
    && response.request().method() === "PUT", { timeout: 15_000 });
  await italianRetryLanguageButton.click();
  assert.equal((await italianLanguageSaved).status(), 200, "Italian is restored for the remaining smoke assertions");
  await page.waitForFunction(() => (globalThis as unknown as {
    document: { documentElement: { lang: string } };
  }).document.documentElement.lang === "it");
  await page.unroute("**/api/__e2e/storage/**");
  await page.unroute("**/api/documents/*/finalize");

  mark("verify uploaded file appears in Documents");
  await page.getByText("qa-smoke.png", { exact: true }).waitFor({ state: "visible", timeout: 15_000 });
  const listedDocumentsResponse = await page.request.get(`${webOrigin}/api/documents?opportunityId=${opportunityId}`);
  assert.equal(listedDocumentsResponse.status(), 200);
  const listedDocuments = await listedDocumentsResponse.json() as Array<Record<string, unknown> & {
    id: string;
    fileName: string;
  }>;
  const uploadedDocument = listedDocuments.find((document) => document.fileName === "qa-smoke.png");
  assert.ok(uploadedDocument, "the owner can list the completed upload");
  assert.equal(uploadedDocument.category, "invoice", "invoice remains document metadata");
  assert.equal(uploadedDocument.documentDate, documentDate);
  assert.equal(uploadedDocument.description, description);
  assert.equal("objectPath" in uploadedDocument, false, "private storage paths are not exposed in document metadata");
  assert.equal("uploadUrl" in uploadedDocument, false, "upload URLs are not persisted as public document links");
  assert.equal("signatureStatus" in uploadedDocument, false, "a contract category does not create a signing status");
  assert.equal("issuedAt" in uploadedDocument, false, "an invoice category does not issue an invoice");
  const invoiceCard = page.getByTestId(`document-${uploadedDocument.id}`);
  assert.equal(
    await invoiceCard.getByTestId("document-record-link").getAttribute("href"),
    `/opportunities?open=${encodeURIComponent(opportunityId)}`,
    "the linked CRM opportunity opens from the archived document",
  );

  mark("recover a pending upload after reloading Documents");
  const recoveryBytes = Buffer.from("%PDF-1.7\nReload recovery fixture\n");
  const createPendingUpload = async (fileName: string, description: string) => {
    const response = await page.request.post(`${webOrigin}/api/documents`, {
      headers: requestHeaders,
      data: {
        fileName,
        fileSize: recoveryBytes.length,
        entityKind: "opportunity",
        entityId: opportunityId,
        category: "contract",
        documentDate,
        description,
      },
    });
    assert.equal(response.status(), 201);
    const grant = await response.json() as { id: string; uploadUrl: string };
    const upload = await page.request.put(grant.uploadUrl, {
      headers: { ...requestHeaders, "content-type": "application/pdf" },
      data: recoveryBytes,
    });
    assert.equal(upload.status(), 204);
    return grant.id;
  };
  const recoveredPendingId = await createPendingUpload("qa-reload-recovery.pdf", "Recovery after browser reload");
  const pendingApiResponse = await page.request.get(`${webOrigin}/api/documents/pending`);
  assert.equal(pendingApiResponse.status(), 200);
  assert.ok(((await pendingApiResponse.json()) as Array<{ id: string }>).some((item) => item.id === recoveredPendingId),
    "the authenticated owner can retrieve the pending upload list");
  await page.goto(`${webOrigin}/documents`);
  const pendingRecoveryCard = page.getByTestId(`pending-document-${recoveredPendingId}`);
  await pendingRecoveryCard.waitFor({ state: "visible" });
  await page.reload();
  await pendingRecoveryCard.waitFor({ state: "visible" });
  await pendingRecoveryCard.getByTestId(`button-retry-pending-document-${recoveredPendingId}`).click();
  const recoveredReadyCard = page.getByTestId(`document-${recoveredPendingId}`);
  await recoveredReadyCard.waitFor({ state: "visible" });
  assert.equal(await page.getByText("qa-reload-recovery.pdf", { exact: true }).count(), 1,
    "retrying after a full page reload verifies and archives the pending file");
  assert.equal((await page.request.delete(`${webOrigin}/api/documents/${recoveredPendingId}`, {
    headers: requestHeaders,
  })).status(), 204, "the browser smoke removes its recovered fixture");

  const removablePendingId = await createPendingUpload("qa-reload-delete.pdf", "Delete after browser reload");
  await page.reload();
  const removablePendingCard = page.getByTestId(`pending-document-${removablePendingId}`);
  await removablePendingCard.waitFor({ state: "visible" });
  await removablePendingCard.getByTestId(`button-delete-pending-document-${removablePendingId}`).click();
  await visible(page.getByRole("alertdialog"));
  await page.getByTestId("button-confirm-ok").click();
  await removablePendingCard.waitFor({ state: "detached" });

  mark("verify private preview, download, and anonymous denial");
  const browser = page.context().browser();
  assert.ok(browser);
  const anonymousContext = await browser.newContext();
  try {
    const anonymousResponses = await Promise.all([
      anonymousContext.request.get(`${webOrigin}/api/documents`),
      anonymousContext.request.get(`${webOrigin}/api/documents/${uploadedDocument.id}/file`),
      anonymousContext.request.get(`${webOrigin}/api/documents/${uploadedDocument.id}/download`),
      anonymousContext.request.delete(`${webOrigin}/api/documents/${uploadedDocument.id}`),
    ]);
    assert.ok(anonymousResponses.every((response) => response.status() === 401),
      "anonymous users cannot list, preview, download, or delete private documents");
  } finally {
    await anonymousContext.close();
  }

  const previewResponse = await page.request.get(`${webOrigin}/api/documents/${uploadedDocument.id}/file`);
  assert.equal(previewResponse.status(), 200);
  assert.match(previewResponse.headers()["content-disposition"] ?? "", /^inline;/);
  assert.equal(previewResponse.headers()["cache-control"], "private, no-store");
  assert.doesNotMatch(previewResponse.headers()["cache-control"] ?? "", /public/i);
  assert.deepEqual(Buffer.from(await previewResponse.body()), imageBytes);

  const downloadResponse = await page.request.get(`${webOrigin}/api/documents/${uploadedDocument.id}/download`);
  assert.equal(downloadResponse.status(), 200);
  assert.match(downloadResponse.headers()["content-disposition"] ?? "", /^attachment;/);
  assert.equal(downloadResponse.headers()["cache-control"], "private, no-store");
  assert.deepEqual(Buffer.from(await downloadResponse.body()), imageBytes);

  const attachmentCard = page.getByTestId(`document-${uploadedDocument.id}`);
  await attachmentCard.getByRole("button", { name: "Anteprima", exact: true }).click();
  const previewDialog = page.getByRole("dialog").last();
  await previewDialog.locator('img[alt="qa-smoke.png"]').waitFor({ state: "visible" });
  assert.equal(
    await previewDialog.locator('img[alt="qa-smoke.png"]').evaluate((image) =>
      (image as unknown as { naturalWidth: number }).naturalWidth),
    1,
    "the private image preview renders for its owner",
  );
  await page.keyboard.press("Escape");
  await previewDialog.waitFor({ state: "hidden" });

  mark("delete the private document and restore dialog focus");
  const deleteButton = attachmentCard.getByRole("button", { name: "Elimina allegato", exact: true });
  await deleteButton.click();
  const deleteConfirmation = page.getByRole("alertdialog");
  mark("cancel document deletion and restore focus");
  await deleteConfirmation.getByRole("button", { name: "Annulla", exact: true }).click();
  await deleteConfirmation.waitFor({ state: "hidden" });
  assert.equal(
    await deleteButton.evaluate((element) => element.matches(":focus")),
    true,
    "canceling the confirmation returns focus to its invoking control",
  );

  mark("close the document deletion confirmation with Escape");
  await deleteButton.click();
  await page.keyboard.press("Escape");
  await deleteConfirmation.waitFor({ state: "hidden" });
  assert.equal(
    await deleteButton.evaluate((element) => element.matches(":focus")),
    true,
    "Escape closes the confirmation without moving focus into the parent page",
  );

  const previousViewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  mark("cancel document deletion on a narrow screen");
  await deleteButton.click();
  const narrowConfirmation = page.getByRole("alertdialog");
  await narrowConfirmation.waitFor({ state: "visible" });
  await page.waitForTimeout(300);
  const confirmationBounds = await narrowConfirmation.boundingBox();
  assert.ok(confirmationBounds);
  assert.ok(confirmationBounds.x >= 0 && confirmationBounds.x + confirmationBounds.width <= 320,
    `the confirmation fits inside narrow mobile viewport gutters (x=${confirmationBounds.x}, width=${confirmationBounds.width}, viewport=${page.viewportSize()?.width})`);
  await page.keyboard.press("Escape");
  await narrowConfirmation.waitFor({ state: "hidden" });
  assert.equal(
    await deleteButton.evaluate((element) => element.matches(":focus")),
    true,
    "mobile confirmation Escape restores focus to the invoking control",
  );
  if (previousViewport) await page.setViewportSize(previousViewport);

  await deleteButton.click();
  const confirmedDelete = page.waitForResponse((response) =>
    response.url().endsWith(`/api/documents/${uploadedDocument.id}`)
    && response.request().method() === "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Elimina", exact: true }).click();
  assert.equal((await confirmedDelete).status(), 204);
  await attachmentCard.waitFor({ state: "detached" });

  mark("clean up a file whose contents do not match its extension");
  const mismatchGrantResponse = await page.request.post(`${webOrigin}/api/documents`, {
    headers: requestHeaders,
    data: {
      fileName: "qa-mismatch.pdf",
      fileSize: imageBytes.length,
      entityKind: "opportunity",
      entityId: opportunityId,
      category: "contract",
      documentDate,
      description: "Validation cleanup fixture",
    },
  });
  assert.equal(mismatchGrantResponse.status(), 201);
  const mismatchGrant = await mismatchGrantResponse.json() as { id: string; uploadUrl: string; contentType: string };
  const privateUploadUrl = new URL(mismatchGrant.uploadUrl, webOrigin);
  assert.equal(privateUploadUrl.origin, new URL(webOrigin).origin);
  assert.match(privateUploadUrl.pathname, /^\/api\/__e2e\/storage\//);
  assert.doesNotMatch(privateUploadUrl.pathname, /public-objects/i);
  const mismatchStorageResponse = await page.request.put(privateUploadUrl.toString(), {
    headers: { "content-type": mismatchGrant.contentType },
    data: imageBytes,
  });
  assert.equal(mismatchStorageResponse.status(), 204);
  const mismatchFinalizeResponse = await page.request.post(
    `${webOrigin}/api/documents/${mismatchGrant.id}/finalize`,
    { headers: requestHeaders },
  );
  assert.equal(mismatchFinalizeResponse.status(), 400);
  assert.equal((await mismatchFinalizeResponse.json() as { error?: string }).error, "FILE_TYPE_MISMATCH");
  assert.equal((await page.request.get(`${webOrigin}/api/documents/${mismatchGrant.id}/file`)).status(), 404,
    "failed content validation removes the pending document and its private bytes");

  mark("archive a contract in Spanish and verify search, filters, reload, and CRM link");
  const spanishLanguageButton = page.locator("aside").getByTestId("button-lang-es");
  if (await spanishLanguageButton.getAttribute("aria-pressed") !== "true") {
    const spanishLanguageSaved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT", { timeout: 15_000 });
    await spanishLanguageButton.click();
    assert.equal((await spanishLanguageSaved).status(), 200, "Spanish is saved as the profile language");
  }
  mark("cancel an upload after an invalid server response and verify cleanup");
  await page.goto(`${webOrigin}/dashboard`);
  await openQuickAction(page, "document");
  const cancelledUploadDialog = page.getByTestId("dialog-document-upload");
  await chooseOption(page, "select-document-entity-kind", "opportunity", "Oportunidad");
  await chooseOption(page, "select-document-entity", opportunityId, opportunityTitle);
  await chooseOption(page, "select-document-category", "invoice", "Factura");
  const cancelledDescription = "Spanish incomplete upload cleanup";
  await page.getByTestId("input-document-date").fill(documentDate);
  await page.getByTestId("input-document-description").fill(cancelledDescription);
  await cancelledUploadDialog.getByTestId("input-document-file").setInputFiles({
    name: "qa-cancel.png",
    mimeType: "image/png",
    buffer: Buffer.from(base64Png, "base64"),
  });
  let cancelledGrantId = "";
  const cancelledGrantResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/documents"
    && response.request().method() === "POST", { timeout: 15_000 });
  await page.route("**/api/documents/*/finalize", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "{invalid-json" });
  });
  await page.getByRole("button", { name: "Subir documento", exact: true }).click();
  const grantPayload = await (await cancelledGrantResponse).json() as { id: string };
  cancelledGrantId = grantPayload.id;
  const invalidResponseError = page.getByTestId("document-upload-error");
  await invalidResponseError.getByText(
    "No se pudo completar. Comprueba la conexión e inténtalo de nuevo.",
    { exact: true },
  ).waitFor({ state: "visible" });
  await visible(page.getByText("Archivo cargado. Completa la verificación antes de guardarlo.", { exact: true }));
  assert.equal(await page.getByTestId("input-document-description").inputValue(), cancelledDescription,
    "the metadata remains available until the incomplete upload is cancelled");
  assert.equal(await page.getByTestId("select-document-entity").innerText(), opportunityTitle);

  await page.getByRole("button", { name: "Eliminar carga", exact: true }).click();
  const cancelDialog = page.getByRole("alertdialog");
  await visible(cancelDialog);
  assert.match(await cancelDialog.innerText(), /¿Eliminar la carga incompleta\?/,
    "the Spanish cancellation dialog explains what will be removed");
  const deletePendingResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/documents/${cancelledGrantId}`
    && response.request().method() === "DELETE", { timeout: 15_000 });
  await page.getByTestId("button-confirm-ok").click();
  assert.equal((await deletePendingResponse).status(), 204, "cancelling removes the incomplete document record");
  assert.equal((await page.request.get(`${webOrigin}/api/documents/${cancelledGrantId}/file`)).status(), 404,
    "cancelling also removes the private temporary file");
  const afterCancelRows = await page.request.get(`${webOrigin}/api/documents?opportunityId=${opportunityId}`);
  assert.equal(afterCancelRows.status(), 200);
  assert.equal(((await afterCancelRows.json()) as Array<{ id: string }>).some((row) => row.id === cancelledGrantId),
    false, "the cancelled upload is absent from the ready archive");
  await page.unroute("**/api/documents/*/finalize");
  await page.waitForFunction(() => {
    const tab = (globalThis as unknown as {
      document: { querySelector: (selector: string) => { disabled?: boolean } | null };
    }).document.querySelector('[data-testid="quick-tab-lead"]');
    return tab?.disabled === false;
  });
  await cancelledUploadDialog.getByRole("button", { name: /Chiudi|Cerrar/ }).click();
  await cancelledUploadDialog.waitFor({ state: "hidden" });
  await page.getByTestId("quick-tab-lead").click();
  await visible(page.getByTestId("quick-form-lead"));

  await page.goto(`${webOrigin}/documents`);
  await visible(page.getByText("No emite facturas ni gestiona cobros", { exact: false }));
  await page.getByTestId("button-global-document-upload").click();
  const contractDialog = page.getByTestId("dialog-document-upload");
  await visible(contractDialog);
  await visible(contractDialog.getByTestId("input-document-file"));
  await chooseOption(page, "select-document-entity-kind", "opportunity", "Oportunidad");
  await chooseOption(page, "select-document-entity", opportunityId, opportunityTitle);
  await chooseOption(page, "select-document-category", "contract", "Contrato");
  const contractDate = "2026-10-12";
  const contractDescription = "Spanish synthetic contract archive fixture";
  await page.getByTestId("input-document-date").fill(contractDate);
  await page.getByTestId("input-document-description").fill(contractDescription);
  await contractDialog.getByTestId("input-document-file").setInputFiles({
    name: "qa-contract.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\nSynthetic contract archive fixture\n"),
  });
  const contractUpload = contractDialog.getByRole("button", { name: "Subir documento", exact: true });
  await contractUpload.click();
  await contractDialog.waitFor({ state: "hidden", timeout: 15_000 });
  await page.getByText("qa-contract.pdf", { exact: true }).waitFor({ state: "visible" });

  const contractSearch = page.getByTestId("input-documents-search");
  await contractSearch.fill(contractDescription);
  const contractCategoryFilter = page.getByTestId("filter-document-category");
  await chooseOption(page, "filter-document-category", "contract", "Contrato");
  const contractCard = page.locator('[data-testid^="document-"]').filter({ hasText: "qa-contract.pdf" }).first();
  await contractCard.waitFor({ state: "visible" });
  assert.ok((await contractCard.innerText()).includes("12/10/2026"), "Spanish UI displays the saved document date");
  assert.ok((await contractCard.innerText()).includes("Oportunidad"), "the contract is linked to the selected opportunity");
  assert.ok((await contractCard.innerText()).includes(contractDescription), "the description is visible in the archive");
  assert.equal(
    await contractCard.getByTestId("document-record-link").getAttribute("href"),
    `/opportunities?open=${encodeURIComponent(opportunityId)}`,
    "the contract links back to its CRM opportunity",
  );
  await contractSearch.fill("no matching archive document");
  await page.getByText("No hay documentos archivados", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await contractCategoryFilter.innerText(), "Contrato");

  await page.reload();
  await visible(page.getByText("No emite facturas ni gestiona cobros", { exact: false }));
  await page.getByText("qa-contract.pdf", { exact: true }).waitFor({ state: "visible" });
  const reloadedContractCard = page.locator('[data-testid^="document-"]').filter({ hasText: "qa-contract.pdf" }).first();
  await reloadedContractCard.getByTestId("document-record-link").click();
  await waitForPathname(page, "/opportunities");
  const linkedOpportunityDialog = page.getByTestId("dialog-edit-opportunity");
  await visible(linkedOpportunityDialog);
  assert.equal(await linkedOpportunityDialog.locator("input").first().inputValue(), opportunityTitle,
    "the CRM link opens the exact linked opportunity after reload");

  await page.goto(`${webOrigin}/documents`);
  const italianLanguageButton = page.locator("aside").getByTestId("button-lang-it");
  if (await italianLanguageButton.getAttribute("aria-pressed") !== "true") {
    const italianLanguageSaved = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT", { timeout: 15_000 });
    await italianLanguageButton.click();
    assert.equal((await italianLanguageSaved).status(), 200, "the later smoke tests retain their Italian baseline");
  }
}

async function runBrowserSmoke(
  webOrigin: string,
  setPhase: (step: string) => void,
  pgBinDir: string,
  databaseUrl: string,
  openClawMockTracePath?: string,
) {
  const mark = (step: string) => {
    setPhase(step);
    if (process.env.E2E_DEBUG === "1") console.log(`DEBUG browser smoke step: ${step}`);
  };
  let resolvedExecutable = process.env.CHROMIUM_PATH ?? "";
  if (!resolvedExecutable) {
    try {
      await access("/repl/tools/bin/chromium");
      resolvedExecutable = "/repl/tools/bin/chromium";
    } catch {
      const result = spawnSync("sh", ["-lc", "command -v chromium || command -v chromium-browser"], { encoding: "utf8" });
      resolvedExecutable = result.status === 0 ? result.stdout.trim() : "";
    }
  }
  assert.ok(resolvedExecutable, "Set CHROMIUM_PATH or install Chromium for the browser smoke suite.");
  const browser: Browser = await chromium.launch({
    executablePath: resolvedExecutable,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 720 },
    ...(process.env.NEXTFORM_OPENCLAW_STATUS_ONLY === "1" ? { serviceWorkers: "block" as const } : {}),
  });
  await blockRemoteFonts(context);
  const blockedStatusRequests: string[] = [];
  if (process.env.NEXTFORM_OPENCLAW_STATUS_ONLY === "1") {
    await context.route("**/*", route => {
      if (new URL(route.request().url()).origin === webOrigin) return route.continue();
      blockedStatusRequests.push("blocked_non_fixture_origin");
      return route.abort("blockedbyclient");
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.name));

  try {
    mark("browser launch and owner setup");
    const authCredentials = await testAuth(page, webOrigin, mark);
    const ownerEmail = authCredentials.email;
    if (process.env.NEXTFORM_ROUTE_SMOKE_ONLY === "1") {
      await runRouteSmoke(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "no uncaught errors in authenticated routes");
      return;
    }
    if (process.env.NEXTFORM_PROPOSAL_RECOVERY_ONLY === "1") {
      await runProposalRecoverySmoke(page, webOrigin, databaseUrl, authCredentials, mark);
      assert.deepEqual(pageErrors, [], "no uncaught errors in proposal recovery");
      return;
    }
    if (process.env.NEXTFORM_OPENCLAW_STATUS_ONLY === "1") {
      assert.ok(openClawMockTracePath);
      await runOpenClawStatusSmoke(page, webOrigin, openClawMockTracePath,
        path.join(path.dirname(openClawMockTracePath), "openclaw-status-case.txt"), mark);
      assert.deepEqual(blockedStatusRequests, [], "app browser must not attempt any external request");
      assert.deepEqual(pageErrors, [], "no uncaught errors in authenticated status flow");
      return;
    }
    if (process.env.NEXTFORM_DOCUMENTS_ONLY === "1") {
      mark("targeted authenticated document archive flow");
      const opportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
        headers: { origin: webOrigin, "sec-fetch-site": "same-origin" },
        data: {
          kind: "opportunity",
          title: `Document archive browser fixture ${randomUUID()}`,
          source: "manual",
          need: "Synthetic invoice and contract archive verification",
          status: "new",
          nextAction: "Review archive fixture",
          nextActionDate: "2026-11-20",
        },
      });
      assert.equal(opportunityResponse.status(), 201);
      const opportunity = await opportunityResponse.json() as { id?: string; title?: string };
      assert.ok(opportunity.id && opportunity.title);
      await testUpload(page, webOrigin, opportunity.id, opportunity.title, mark);
      assert.deepEqual(pageErrors, [], "the document archive flow should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_MESSAGE_EDIT_ONLY === "1") {
      mark("targeted authenticated manual-message edit");
      await exerciseManualLeadMessageEditing(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the manual-message flow should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_ACTIVITY_DELETE_ONLY === "1") {
      mark("targeted authenticated activity deletion");
      await exerciseActivityDeletion(page, browser, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the activity delete flow should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_CLIENT_TIMELINE_PARTIAL_ONLY === "1") {
      mark("targeted authenticated partial client timeline recovery");
      await exercisePartialClientTimeline(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the partial client timeline flow should not trigger browser errors");
      console.log("PASS: Italian and Spanish partial client timeline failures preserve successful histories and recover in chronological order.");
      return;
    }
    if (process.env.NEXTFORM_OPPORTUNITY_CYCLE_ONLY === "1") {
      mark("targeted authenticated opportunity lifecycle");
      await exerciseOpportunityCycle(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the opportunity lifecycle should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_OUTLOOK_SYNC_ONLY === "1") {
      mark("targeted authenticated Outlook email synchronization feedback");
      await exerciseOutlookSyncFeedback(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the Outlook sync flow should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_OUTLOOK_CALENDAR_ONLY === "1") {
      mark("targeted authenticated Outlook Calendar read and confirmed creation");
      await exerciseOutlookCalendarFlow(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the Outlook Calendar flow should not trigger browser errors");
      console.log("PASS: Outlook Calendar read preview, bilingual UI, no Graph write before confirmation, and confirmed event creation.");
      return;
    }
    if (process.env.NEXTFORM_MICROSOFT_OAUTH_ONLY === "1") {
      mark("targeted authenticated Microsoft OAuth new-tab navigation and callback UX");
      await exerciseMicrosoftOAuthEntryPoints(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the Microsoft OAuth navigation flow should not trigger browser errors");
      console.log("PASS: Outlook OAuth new-tab navigation, separate Email/Calendar return states, retry, and setup messaging.");
      return;
    }
    if (process.env.NEXTFORM_OPPORTUNITY_UNSAVED_ONLY === "1") {
      mark("targeted authenticated opportunity unsaved-changes protection");
      await exerciseOpportunityUnsavedChanges(page, webOrigin, mark);
      assert.deepEqual(pageErrors, [], "the opportunity edit flow should not trigger browser errors");
      return;
    }
    if (process.env.NEXTFORM_AGENT_CRM_ONLY === "1") {
      mark("targeted authenticated agent CRM activity intent");
      const originHeaders = { origin: webOrigin, "sec-fetch-site": "same-origin" };
      const opportunityResponse = await page.request.post(`${webOrigin}/api/records`, {
        headers: originHeaders,
        data: {
          kind: "opportunity",
          title: "Isolated agent CRM linked opportunity",
          source: "manual",
          need: "Agent CRM regression fixture",
          status: "new",
          nextAction: "Review test fixture",
          nextActionDate: "2026-11-07",
        },
      });
      assert.equal(opportunityResponse.status(), 201, "create only an isolated linked opportunity");
      const opportunity = await opportunityResponse.json() as { id?: string };
      assert.ok(opportunity.id);
      await runAgentChatCrmSmoke(page, webOrigin, opportunity.id, mark);
      assert.deepEqual(pageErrors, [], "the targeted agent CRM flow should not trigger browser errors");
      console.log("PASS: authenticated agent CRM activity routing, named opportunity link, no-write preview, confirmation, persistence, and IT/ES fixture flows.");
      return;
    }
    if (process.env.NEXTFORM_OPENCLAW_CONTEXT_ONLY === "1") {
      mark("targeted authenticated OpenClaw context parity in browser with mock provider");
      assert.ok(openClawMockTracePath, "the isolated OpenClaw provider mock must be configured");
      await exerciseOpenClawContextBrowser(page, webOrigin, pgBinDir, databaseUrl, ownerEmail, openClawMockTracePath, mark);
      assert.deepEqual(pageErrors, [], "the authenticated OpenClaw browser flow should not trigger browser errors");
      return;
    }

    mark("isolated test-data namespace and bilingual settings");
    await page.goto(`${webOrigin}/settings`, { waitUntil: "domcontentloaded" });
    await visible(page.getByTestId("section-test-data"));
    assert.ok(await page.getByText("Test e dati di prova", { exact: true }).isVisible());
    await page.getByTestId("button-start-test-session").click();
    await visible(page.getByTestId("banner-active-test-scope"));
    const testData = await page.evaluate(async () => {
      const scope = JSON.parse(sessionStorage.getItem("nextform.test-data.scope.v1") || "null") as {
        sessionId: string; scopeToken: string;
      } | null;
      if (!scope) return { missingScope: true };
      const scopeHeaders = {
        "content-type": "application/json",
        "x-nextform-test-session": scope.sessionId,
        "x-nextform-test-scope": scope.scopeToken,
      };
      const created = await fetch("/api/records", {
        method: "POST", credentials: "same-origin", headers: scopeHeaders,
        body: JSON.stringify({ kind: "prompt", title: "isolated smoke prompt", content: "test only" }),
      });
      const scopedRecords = await fetch("/api/records", { credentials: "same-origin", headers: scopeHeaders }).then((r) => r.json());
      const normalRecords = await fetch("/api/records", { credentials: "same-origin" }).then((r) => r.json());
      const normalSummary = await fetch("/api/summary", { credentials: "same-origin" }).then((r) => r.json());
      const normalBackup = await fetch("/api/backup", { credentials: "same-origin" }).then((r) => r.json());
      const scopedExportStatus = (await fetch("/api/backup", { credentials: "same-origin", headers: scopeHeaders })).status;
      const invalidScopeStatus = (await fetch("/api/records", {
        credentials: "same-origin",
        headers: { "x-nextform-test-session": scope.sessionId, "x-nextform-test-scope": "invalid" },
      })).status;
      return {
        sessionId: scope.sessionId,
        createStatus: created.status,
        scopedCount: Array.isArray(scopedRecords) ? scopedRecords.length : -1,
        normalCount: Array.isArray(normalRecords) ? normalRecords.length : -1,
        normalSummaryHasTest: JSON.stringify(normalSummary).includes("isolated smoke prompt"),
        normalExportHasTest: JSON.stringify(normalBackup).includes("isolated smoke prompt"),
        scopedExportStatus,
        invalidScopeStatus,
      };
    });
    if (!("sessionId" in testData)) throw new Error("test session scope was not created");
    assert.equal(testData.createStatus, 201);
    assert.equal(testData.scopedCount, 1);
    assert.equal(testData.normalCount, 0, "test records are not visible in normal CRM reads");
    assert.equal(testData.normalSummaryHasTest, false, "test records are not included in normal overview data");
    assert.equal(testData.normalExportHasTest, false, "normal export excludes test namespace records");
    assert.equal(testData.scopedExportStatus, 403, "exports are blocked while a test namespace is active");
    assert.equal(testData.invalidScopeStatus, 403, "test scope cannot be selected with an invalid token");
    await page.reload();
    await visible(page.getByTestId("section-test-data"));
    const sessionRow = page.getByTestId(`test-session-${testData.sessionId}`);
    await visible(sessionRow);
    assert.match(await page.getByTestId(`test-session-count-${testData.sessionId}`).innerText(), /^1\b/);
    assert.equal(await page.getByTestId(`test-session-type-${testData.sessionId}`).innerText(), "Sessione manuale");
    assert.match(await page.getByTestId(`test-session-status-${testData.sessionId}`).innerText(), /Attiva/);
    const spanishDataSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT" && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await spanishDataSave;
    await visible(page.getByText("Pruebas y datos de prueba", { exact: true }));
    await visible(sessionRow.getByRole("button", { name: "Eliminar prueba" }));
    const italianDataSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT" && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await italianDataSave;
    await visible(page.getByText("Test e dati di prova", { exact: true }));
    await sessionRow.getByRole("button", { name: "Elimina test" }).click();
    const deleteDialog = page.getByRole("alertdialog");
    await visible(deleteDialog);
    assert.match(await deleteDialog.innerText(), /1 record/);
    await page.getByTestId("button-confirm-cancel").click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("alertdialog").isVisible().catch(() => false), false,
      "cancel closes the confirmation dialog");
    const afterCancel = await page.evaluate(async () => {
      const scope = JSON.parse(sessionStorage.getItem("nextform.test-data.scope.v1") || "null") as {
        sessionId: string; scopeToken: string;
      };
      const response = await fetch("/api/records", {
        credentials: "same-origin",
        headers: { "x-nextform-test-session": scope.sessionId, "x-nextform-test-scope": scope.scopeToken },
      });
      return response.json() as Promise<unknown[]>;
    });
    assert.equal(afterCancel.length, 1, "cancelling confirmation does not delete test records");

    await page.route(`**/api/test-data/sessions/${testData.sessionId}`, async (route) => {
      if (route.request().method() !== "DELETE") {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          sessionId: testData.sessionId,
          status: "cleaning",
          deletedCounts: {},
          remainingCounts: { nextform_records: 1 },
          deletedTotal: 0,
          remainingTotal: 1,
          errorCode: "TEST_CLEANUP_IN_PROGRESS",
        }),
      });
    });
    await sessionRow.getByRole("button", { name: "Elimina test" }).click();
    await page.getByTestId("button-confirm-ok").click();
    await visible(page.getByTestId("text-test-data-result"));
    assert.match(await page.getByTestId("text-test-data-result").innerText(), /Pulizia già in corso/);
    await page.unroute(`**/api/test-data/sessions/${testData.sessionId}`);
    assert.match(await page.getByTestId(`test-session-status-${testData.sessionId}`).innerText(), /Attiva/);
    await sessionRow.getByRole("button", { name: "Elimina test" }).click();
    await page.getByTestId("button-confirm-ok").click();
    await visible(page.getByTestId("text-test-data-result"));
    assert.ok((await page.getByTestId("text-test-data-result").innerText()).includes("1 record eliminati"));
    await page.getByTestId(`test-session-status-${testData.sessionId}`)
      .getByText(/Pulita|Limpia/).waitFor({ state: "visible" });
    assert.match(await page.getByTestId(`test-session-count-${testData.sessionId}`).innerText(), /^1\b/,
      "generated record count remains visible after cleanup");

    await page.getByTestId("button-start-test-session").click();
    await visible(page.getByTestId("banner-active-test-scope"));
    await page.evaluate(async () => {
      const scope = JSON.parse(sessionStorage.getItem("nextform.test-data.scope.v1") || "null") as {
        sessionId: string; scopeToken: string;
      };
      await fetch("/api/records", {
        method: "POST", credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-nextform-test-session": scope.sessionId,
          "x-nextform-test-scope": scope.scopeToken,
        },
        body: JSON.stringify({ kind: "prompt", title: "bulk cleanup smoke prompt", content: "test only" }),
      });
    });
    await page.getByTestId("button-delete-all-test-data").click();
    assert.match(await page.getByRole("alertdialog").innerText(), /1 record/);
    await page.getByRole("button", { name: "Conferma eliminazione" }).click();
    await visible(page.getByTestId("text-test-data-result"));
    assert.ok((await page.getByTestId("text-test-data-result").innerText()).includes("Pulizia completata"));
    assert.equal(await page.getByTestId("banner-active-test-scope").count(), 0);
    const cleanupState = await page.evaluate(async () =>
      fetch("/api/test-data/sessions", { credentials: "same-origin" }).then((response) => response.json()) as Promise<Array<{
        status: string; recordCount: number; generatedRecordCount: number;
      }>>,
    );
    assert.ok(cleanupState.length >= 2);
    assert.ok(cleanupState.every((session) => session.status === "cleaned" && session.recordCount === 0),
      "all test namespaces contain zero live records after cleanup");
    assert.ok(cleanupState.some((session) => session.generatedRecordCount > 0),
      "historical generated record counts remain visible after cleanup");
    console.log("PASS: isolated test-data lifecycle, cancel/409 handling, protected real data, empty namespace, counts, and Italian/Spanish UI.");
    if (process.env.NEXTFORM_TEST_DATA_ONLY === "1") return;

    await runRouteSmoke(page, webOrigin, mark);

    for (const viewport of [
      { name: "desktop", width: 1440, height: 900 },
      { name: "mobile", width: 390, height: 760 },
    ] as const) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`${webOrigin}/dashboard`);
      for (const action of ["lead", "opportunity", "activity", "document", "prompt"] as const) {
        mark(`open ${viewport.name} quick-action modal: ${action}`);
        await openQuickAction(page, action);
        await assertQuickActionInitialFocus(page, action);
        await assertQuickActionFitsViewport(page, action);
        mark(`close ${viewport.name} quick-action modal: ${action}`);
        await closeQuickAction(page);
        await page.waitForFunction((testId) => {
          const active = (globalThis as unknown as { document: { activeElement: unknown; querySelector: (selector: string) => unknown } }).document;
          return active.activeElement === active.querySelector(`[data-testid="${testId}"]`);
        }, `global-quick-action-${action}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto(`${webOrigin}/dashboard`);

    mark("quick-action validation");
    await openQuickAction(page, "lead");
    await page.getByTestId("quick-lead-name").fill("QA contact");
    await page.getByTestId("quick-lead-message").fill("QA validation only");
    await page.getByTestId("quick-lead-email").fill("not-an-email");
    await page.getByTestId("quick-save-lead").click();
    await page.getByTestId("quick-action-error").waitFor({ state: "visible" });
    assert.equal(await page.getByTestId("quick-lead-name").inputValue(), "QA contact");
    assert.equal(await page.getByTestId("quick-lead-message").inputValue(), "QA validation only");
    await closeQuickAction(page);

    mark("keyboard focus in quick-action modal");
    const leadTrigger = page.getByTestId("global-quick-action-lead");
    await leadTrigger.focus();
    await page.keyboard.press("Enter");
    const quickDialog = page.getByTestId("dialog-quick-action");
    await visible(quickDialog);
    await page.getByTestId("quick-lead-name").waitFor({ state: "visible" });
    const focusInsideBeforeTab = await quickDialog.evaluate((element) =>
      element.contains(element.ownerDocument.activeElement as never));
    assert.ok(focusInsideBeforeTab, "keyboard activation moves focus into the dialog");
    await page.keyboard.press("Tab");
    const focusInsideAfterTab = await quickDialog.evaluate((element) =>
      element.contains(element.ownerDocument.activeElement as never));
    assert.ok(focusInsideAfterTab, "keyboard focus remains trapped inside the dialog");
    await page.keyboard.press("Escape");
    await quickDialog.waitFor({ state: "hidden" });
    const focusReturned = await leadTrigger.evaluate((element) =>
      element === element.ownerDocument.activeElement);
    assert.ok(focusReturned, "focus returns to the launch button");

    mark("switch language to Spanish");
    const spanishSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await spanishSave;
    assert.equal(await page.getByTestId("global-quick-action-lead").getAttribute("aria-label"), "Nuevo lead");
    mark("reload persisted Spanish preference");
    await page.reload();
    await visible(page.getByTestId("global-quick-create"));
    assert.equal(await page.getByTestId("global-quick-action-lead").getAttribute("aria-label"), "Nuevo lead");
    mark("switch language back to Italian");
    const italianSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await italianSave;
    assert.equal(await page.getByTestId("global-quick-action-lead").getAttribute("aria-label"), "Nuovo lead");

    mark("complete quick-action lead, opportunity, activity, and prompt create flows");
    await exerciseQuickActionCreateFlows(page, webOrigin, mark);

    mark("Inbox lead details and linked opportunity flow");
    await exerciseLeadInboxOpportunityFlow(page, webOrigin, mark);

    mark("manual lead message edit, persistence, and external-source protection");
    await exerciseManualLeadMessageEditing(page, webOrigin, mark);

    mark("Business Scraper bilingual OSM and authorized-URL UI");
    await page.goto(`${webOrigin}/business-scraper`);
    await visible(page.getByRole("heading", { name: "Business scraper" }));
    await visible(page.getByRole("button", { name: "OpenStreetMap" }));
    await visible(page.getByText("Ricerca avviata solo su tua richiesta.", { exact: false }));
    await visible(page.getByText("© OpenStreetMap contributors · ODbL"));
    const spanishScraperSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await spanishScraperSave;
    await visible(page.getByText("Búsqueda iniciada solo a petición tuya.", { exact: false }));
    await visible(page.getByText("Atribución obligatoria:", { exact: false }));
    await page.getByRole("button", { name: "URL autorizadas" }).click();
    await visible(page.getByText("Sitios autorizados", { exact: false }));
    const italianScraperSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await italianScraperSave;
    await page.getByRole("button", { name: "URL autorizzati" }).click();
    const businessForm = page.getByLabel("URL dei siti autorizzati");
    await page.getByLabel("Settore").fill("consulenza");
    await page.getByLabel("Nicchia").fill("studi");
    await page.getByLabel("Località").fill("Milano");
    await businessForm.fill("http://example.test");
    await page.getByText("Confermo di avere il diritto di consultare questi siti pubblici", { exact: false }).click();
    assert.ok(await page.getByRole("button", { name: "Avvia ricerca" }).isDisabled(), "invalid HTTP URL cannot start a scan");

    mark("OSM unavailable retry, retained search, URL fallback, and bilingual messages");
    await page.reload();
    await visible(page.getByRole("heading", { name: "Business scraper" }));
    await page.getByLabel("Settore").fill("ristorazione");
    await page.getByLabel("Località").fill("Madrid");
    await page.getByTestId("business-scraper-osm-category").click();
    await page.getByRole("option", { name: "Ristoranti" }).click();
    const spanishOsmSettings = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await spanishOsmSettings;
    await visible(page.getByText("Confirmo la búsqueda solicitada.", { exact: false }));
    await page.getByText("Confirmo la búsqueda solicitada.", { exact: false }).click();
    let osmPostAttempts = 0;
    const failOsmPreflight = async (route: Route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      osmPostAttempts++;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "OSM_PROVIDER_UNAVAILABLE" }),
      });
    };
    const osmScansRoute = /\/api\/business-scraper\/scans(?:\?.*)?$/;
    await page.route(osmScansRoute, failOsmPreflight);
    const waitForOsmPost = () => page.waitForRequest((request) =>
      request.method() === "POST" && osmScansRoute.test(new URL(request.url()).pathname),
    { timeout: 15_000 });
    const firstOsmPost = waitForOsmPost();
    await page.getByRole("button", { name: "Iniciar investigación" }).click();
    await firstOsmPost;
    assert.equal(osmPostAttempts, 1, "the scan request is intercepted; no live OSM search is sent");
    await visible(page.getByText("Proveedor no disponible — reintentar", { exact: false }).first());
    assert.equal(await page.getByLabel("Sector").inputValue(), "ristorazione");
    assert.equal(await page.getByLabel("Ubicación").inputValue(), "Madrid");
    const retryOsmPost = waitForOsmPost();
    await page.getByRole("button", { name: "Reintentar" }).click();
    await retryOsmPost;
    await visible(page.getByText("Proveedor no disponible — reintentar", { exact: false }).first());
    assert.equal(osmPostAttempts, 2, "manual retry makes exactly one additional preflight request");
    await page.getByRole("button", { name: "Cambiar a URL autorizadas" }).click();
    await visible(page.getByText("Sitios autorizados", { exact: false }));
    assert.equal(await page.getByLabel("Sector").inputValue(), "ristorazione", "URL fallback retains sector");
    assert.equal(await page.getByLabel("Ubicación").inputValue(), "Madrid", "URL fallback retains location");

    const italianOsmSettings = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await italianOsmSettings;
    await visible(page.getByRole("button", { name: "URL autorizzati" }));
    await page.getByRole("button", { name: "OpenStreetMap" }).click();
    await visible(page.getByText("Confermo la ricerca su richiesta.", { exact: false }));
    await page.getByText("Confermo la ricerca su richiesta.", { exact: false }).click();
    const italianOsmPost = waitForOsmPost();
    await page.getByRole("button", { name: "Avvia ricerca" }).click();
    await italianOsmPost;
    assert.equal(osmPostAttempts, 3, "Italian preflight error is also generated without a live OSM call");
    await visible(page.getByText("Provider non disponibile — riprova", { exact: false }).first());
    await page.unroute(osmScansRoute, failOsmPreflight);
    await page.setViewportSize({ width: 390, height: 760 });
    const scraperMobileWidth = await page.locator("body").evaluate((element) => ({
      body: element.ownerDocument.documentElement.scrollWidth,
      viewport: element.ownerDocument.documentElement.clientWidth,
    }));
    assert.ok(scraperMobileWidth.body <= scraperMobileWidth.viewport, "Business Scraper fits a mobile viewport");
    await page.setViewportSize({ width: 1440, height: 720 });
    mark("Integration Hub public and unconfigured search providers");
    await page.goto(`${webOrigin}/connections`);
    await page.getByTestId("panel-integration-hub").locator("summary").first().click();
    mark("OpenStreetMap Integration Hub card");
    await visible(page.getByTestId("integration-openstreetmap"));
    mark("Google Places Integration Hub card");
    await visible(page.getByTestId("integration-google_places"));
    await visible(page.getByTestId("integration-automations-panel"));
    assert.match(await page.getByTestId("status-integration-openstreetmap").innerText(), /Non verificato/i);
    assert.match(await page.getByTestId("status-integration-google_places").innerText(), /Da configurare/i);
    assert.match(await page.getByText("Automazioni assistite", { exact: true }).innerText(), /Automazioni assistite/);
    mark("Integration Hub automation rules bilingual labels");
    const integrationSpanishSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-es").click();
    await integrationSpanishSave;
    await visible(page.getByText("Automatizaciones asistidas", { exact: true }));
    const integrationItalianSave = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/settings"
      && response.request().method() === "PUT"
      && response.ok(), { timeout: 15_000 });
    await page.locator("aside").getByTestId("button-lang-it").click();
    await integrationItalianSave;

    mark("desktop sidebar navigation");
    const desktopNavigation = page.locator("aside nav").first();
    const desktopScroll = await desktopNavigation.evaluate((element) => {
      const nav = element as unknown as { scrollTop: number; scrollHeight: number; clientHeight: number };
      nav.scrollTop = nav.scrollHeight;
      return {
        overflowY: element.ownerDocument.defaultView?.getComputedStyle(element).overflowY,
        scrollTop: nav.scrollTop,
        maxScroll: nav.scrollHeight - nav.clientHeight,
      };
    });
    assert.equal(desktopScroll.overflowY, "auto");
    if (desktopScroll.maxScroll > 0) assert.ok(desktopScroll.scrollTop > 0, "desktop navigation scrolls independently");
    const settingsLink = page.getByTestId("link-nav-settings");
    await settingsLink.scrollIntoViewIfNeeded();
    await visible(settingsLink);
    await visible(page.getByTestId("button-signout"));
    await settingsLink.click();
    await page.waitForURL("**/settings");

    mark("mobile sidebar navigation");
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto(`${webOrigin}/dashboard`);
    await page.getByTestId("button-mobile-menu").click();
    const mobileNavigation = page.locator("#mobile-navigation-drawer nav");
    await visible(mobileNavigation);
    const mobileScroll = await mobileNavigation.evaluate((element) => {
      const nav = element as unknown as { scrollTop: number; scrollHeight: number; clientHeight: number };
      nav.scrollTop = nav.scrollHeight;
      return {
        overflowY: element.ownerDocument.defaultView?.getComputedStyle(element).overflowY,
        scrollTop: nav.scrollTop,
        maxScroll: nav.scrollHeight - nav.clientHeight,
      };
    });
    assert.equal(mobileScroll.overflowY, "auto");
    if (mobileScroll.maxScroll > 0) assert.ok(mobileScroll.scrollTop > 0, "mobile drawer scrolls independently");
    await visible(page.getByTestId("drawer-link-nav-settings"));
    await visible(page.getByTestId("button-signout-mobile-drawer"));
    await page.getByTestId("button-mobile-menu-close").click();

    mark("duplicate opportunity and prompt responses");
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto(`${webOrigin}/dashboard`);
    mark("create and handle duplicate opportunity response");
    const opportunityId = await assertDuplicateUiResponse(
      page,
      webOrigin,
      "opportunity",
      `E2E opportunity ${randomUUID()}`,
      mark,
    );
    await assertActivityDedupEndpoint(page, webOrigin, opportunityId, mark);
    mark("create and handle duplicate prompt response");
    const promptId = await assertDuplicateUiResponse(
      page,
      webOrigin,
      "prompt",
      `E2E prompt ${randomUUID()}`,
      mark,
    );
    assert.ok(opportunityId && promptId);

    mark("navigate to Kanban");
    await page.goto(`${webOrigin}/dashboard`);
    await visible(page.getByTestId("global-quick-create"));
    await page.goto(`${webOrigin}/opportunities`);
    mark("select Kanban view");
    await page.getByRole("button", { name: "Vista kanban" }).click();
    const kanban = page.getByRole("region", { name: /Colonne della pipeline/ });
    await visible(kanban);
    mark("verify stage columns");
    await page.getByTestId("column-new").waitFor({ state: "visible" });
    const desktopBoard = await kanban.evaluate((element) => ({
      overflowX: element.ownerDocument.defaultView?.getComputedStyle(element).overflowX,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    assert.equal(desktopBoard.overflowX, "auto");

    mark("verify mobile Kanban scrolling");
    await page.setViewportSize({ width: 390, height: 600 });
    const mobileBoard = await kanban.evaluate((element) => ({
      overflowX: element.ownerDocument.defaultView?.getComputedStyle(element).overflowX,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }));
    assert.equal(mobileBoard.overflowX, "auto");
    assert.ok(mobileBoard.scrollWidth > mobileBoard.clientWidth, "mobile Kanban exposes controlled horizontal scrolling");
    await kanban.evaluate((element) => {
      (element as unknown as { scrollLeft: number }).scrollLeft = 900;
    });
    await page.waitForTimeout(300);
    assert.ok(await kanban.evaluate((element) =>
      (element as unknown as { scrollLeft: number }).scrollLeft > 0));

    await exerciseOpportunityCycle(page, webOrigin, mark);

    mark("get opportunity to link document");
    const opportunityResponse = await page.request.get(`${webOrigin}/api/records?kind=opportunity`);
    assert.equal(opportunityResponse.status(), 200);
    const opportunities = await opportunityResponse.json() as Array<{ id: string; title: string }>;
    const linkedOpportunity = opportunities.find((item) => item.id === opportunityId);
    assert.ok(linkedOpportunity, "test opportunity remains available in the isolated account");

    mark("run document upload smoke in a fresh authenticated page");
    const uploadContext = await browser.newContext({
      viewport: { width: 1440, height: 720 },
      storageState: await context.storageState(),
    });
  await blockRemoteFonts(uploadContext);
    const uploadPage = await uploadContext.newPage();
    uploadPage.setDefaultTimeout(30_000);
    uploadPage.setDefaultNavigationTimeout(30_000);
    const uploadPageErrors: string[] = [];
    uploadPage.on("pageerror", (error) => uploadPageErrors.push(error.name));
    try {
      await testUpload(uploadPage, webOrigin, opportunityId, linkedOpportunity.title, mark);
      assert.deepEqual(uploadPageErrors, [], "the document archive flow should not trigger browser errors");
    } finally {
      await uploadContext.close();
    }
    await runAgentChatCrmSmoke(page, webOrigin, opportunityId, mark);
    await runAcquisitionStrategySmoke(page, webOrigin, mark);
    await exerciseBusinessScraperProvenance(page, webOrigin, pgBinDir, databaseUrl, ownerEmail, mark);
    await verifyBrowserSessionEnd(page, webOrigin, pgBinDir, databaseUrl, authCredentials, mark);
    assert.deepEqual(pageErrors, [], "no uncaught browser errors");
  } catch (error) {
    const directory = path.join(root, ".local", "browser-artifacts");
    try {
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: path.join(directory, "last-failure.png"), fullPage: true });
      await writeFile(path.join(directory, "last-failure.json"), JSON.stringify({
        route: new URL(page.url()).pathname,
        pageErrors,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
    } catch {
      // Artifact failures must not replace the test failure.
    }
    throw error;
  } finally {
    await context.close();
    await browser.close();
  }
}

async function main() {
  const openAIKeyConfigured = Boolean(process.env.OPENAI_API_KEY?.trim());
  const messageEditOnly = process.env.NEXTFORM_MESSAGE_EDIT_ONLY === "1";
  const activityDeleteOnly = process.env.NEXTFORM_ACTIVITY_DELETE_ONLY === "1";
  const partialClientTimelineOnly = process.env.NEXTFORM_CLIENT_TIMELINE_PARTIAL_ONLY === "1";
  const opportunityCycleOnly = process.env.NEXTFORM_OPPORTUNITY_CYCLE_ONLY === "1";
  const opportunityUnsavedOnly = process.env.NEXTFORM_OPPORTUNITY_UNSAVED_ONLY === "1";
  const agentCrmOnly = process.env.NEXTFORM_AGENT_CRM_ONLY === "1";
  const proposalRecoveryOnly = process.env.NEXTFORM_PROPOSAL_RECOVERY_ONLY === "1";
  const openClawContextOnly = process.env.NEXTFORM_OPENCLAW_CONTEXT_ONLY === "1";
  const openClawStatusOnly = process.env.NEXTFORM_OPENCLAW_STATUS_ONLY === "1";
  const documentsOnly = process.env.NEXTFORM_DOCUMENTS_ONLY === "1";
  const outlookSyncOnly = process.env.NEXTFORM_OUTLOOK_SYNC_ONLY === "1";
  const outlookCalendarOnly = process.env.NEXTFORM_OUTLOOK_CALENDAR_ONLY === "1";
  const microsoftOAuthOnly = process.env.NEXTFORM_MICROSOFT_OAUTH_ONLY === "1";
  const routesOnly = process.env.NEXTFORM_ROUTE_SMOKE_ONLY === "1";
  const focusedFlowOnly = outlookSyncOnly || proposalRecoveryOnly || messageEditOnly || activityDeleteOnly || partialClientTimelineOnly || opportunityCycleOnly || opportunityUnsavedOnly || agentCrmOnly || openClawContextOnly || openClawStatusOnly || documentsOnly || outlookCalendarOnly || microsoftOAuthOnly || routesOnly;
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "nextform-quick-actions-e2e-"));
  const pgData = path.join(tempRoot, "postgres");
  const pgSocket = path.join(tempRoot, "socket");
  const testStorage = path.join(tempRoot, "private-storage");
  const postgresLog = path.join(tempRoot, "postgres.log");
  const baseEnv = sanitizedEnvironment();
  let pgStarted = false;
  let apiProcess: RunningProcess | undefined;
  let webProcess: RunningProcess | undefined;
  let phase = "temporary PostgreSQL setup";
  let pgBinDir = "";
  let databasePort = 0;
  let apiPort = 0;
  let webPort = 0;
  let openClawMockTracePath: string | undefined;
  const skipBrowserE2E = process.env.NEXTFORM_SKIP_BROWSER_E2E === "1";
  const liveOpenAiOnly = skipBrowserE2E && process.env.NEXTFORM_OPENAI_LIVE_TEST === "1";

  try {
    pgBinDir = findPostgresBinDir();
    const allocatedPorts = new Set<number>();
    databasePort = await reservePort(allocatedPorts);
    apiPort = await reservePort(allocatedPorts);
    webPort = await reservePort(allocatedPorts);
    await mkdir(pgSocket);

    runCommand("isolated initdb", path.join(pgBinDir, "initdb"), [
      "-D", pgData, "-A", "trust", "-U", "postgres", "--no-locale", "--encoding=UTF8",
    ], baseEnv);
    pgStarted = true;
    runCommand("isolated PostgreSQL startup", path.join(pgBinDir, "pg_ctl"), [
      "-D", pgData, "-o", `-F -h 127.0.0.1 -p ${databasePort} -k ${pgSocket}`,
      "-l", postgresLog, "start",
    ], baseEnv);
    runCommand("isolated test database creation", path.join(pgBinDir, "createdb"), [
      "-h", "127.0.0.1", "-p", String(databasePort), "-U", "postgres", databaseName,
    ], baseEnv);

    const databaseUrl = `postgresql://postgres@127.0.0.1:${databasePort}/${databaseName}`;
    assert.ok(databaseUrl.includes(databaseName), "database is explicitly isolated");
    const testEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      DATABASE_URL: databaseUrl,
      NODE_ENV: "test",
      SESSION_SECRET: randomBytes(48).toString("hex"),
      PRIVATE_OBJECT_DIR: "nextform-e2e-private-bucket",
      NEXTFORM_TEST_STORAGE_DIR: testStorage,
      NEXTFORM_ISOLATED_DATABASE: "1",
      NEXTFORM_ENABLE_WEBHOOK_WORKER: "0",
      NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC: "0",
    };
    if (openClawStatusOnly) {
      assert.notEqual(process.env.NEXTFORM_OPENAI_LIVE_TEST, "1", "status-only suite cannot enable live tests");
      openClawMockTracePath = path.join(tempRoot, "openclaw-status-trace.txt");
      const preloaderPath = path.join(tempRoot, "openclaw-status-preload.mjs");
      await writeFile(openClawMockTracePath, "", { mode: 0o600 });
      await writeFile(path.join(tempRoot, "openclaw-status-case.txt"), "ok");
      await writeFile(preloaderPath, openClawStatusPreloaderSource());
      testEnv.OPENCLAW_GATEWAY_URL = "https://gateway.example.test";
      testEnv.OPENCLAW_GATEWAY_TOKEN = randomBytes(32).toString("hex");
      testEnv.NEXTFORM_OPENCLAW_MOCK_TRACE = openClawMockTracePath;
      testEnv.NEXTFORM_OPENCLAW_STATUS_CASE = path.join(tempRoot, "openclaw-status-case.txt");
      testEnv.NODE_OPTIONS = `--import=${preloaderPath}`;
      delete testEnv.OPENCLAW_GATEWAY_LOCAL_MODE;
      delete testEnv.NEXTFORM_ENABLE_WEBHOOK_WORKER;
      delete testEnv.NEXTFORM_ENABLE_SCHEDULED_OUTLOOK_SYNC;
      delete testEnv.OPENCLAW_ALLOW_LIVE_MODEL_CHECK;
    } else if (openClawContextOnly) {
      openClawMockTracePath = path.join(tempRoot, "openclaw-mock-trace.txt");
      const mockPreloaderPath = path.join(tempRoot, "openclaw-mock-preload.mjs");
      await writeFile(openClawMockTracePath, "", { mode: 0o600 });
      await writeFile(mockPreloaderPath, openClawMockPreloaderSource(), { mode: 0o600 });
      testEnv.OPENCLAW_GATEWAY_URL = "https://gateway.example.test";
      testEnv.OPENCLAW_GATEWAY_TOKEN = randomBytes(32).toString("hex");
      delete testEnv.OPENCLAW_GATEWAY_LOCAL_MODE;
      testEnv.NEXTFORM_OPENCLAW_MOCK_TRACE = openClawMockTracePath;
      testEnv.NODE_OPTIONS = `--import=${mockPreloaderPath}`;
    }

    phase = "isolated schema setup";
    runCommand("schema push to disposable database", "pnpm", [
      "--filter", "@workspace/db", "run", "push",
    ], testEnv);
    if (!focusedFlowOnly && !routesOnly) {
      phase = "isolated test-data namespace lifecycle tests";
      runCommand("isolated test-data cleanup, TTL, retry, and audit tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/test-data-isolation.test.ts",
      ], testEnv);
    }

    if (process.env.NEXTFORM_TEST_DATA_ONLY !== "1" && !focusedFlowOnly && !routesOnly) {
      phase = "isolated authentication, document, and concurrent deduplication tests";
      for (const [label, testPath] of [
        ["authentication isolation tests", "../artifacts/api-server/tests/auth.test.ts"],
        ["authenticated OpenClaw chat tests", "../artifacts/api-server/tests/openclaw-chat.test.ts"],
        ["private document storage tests", "../artifacts/api-server/tests/documents.test.ts"],
        ["concurrent opportunity/prompt deduplication tests", "../artifacts/api-server/tests/record-deduplication.test.ts"],
      ] as const) {
        const result = runCommand(label, "pnpm", ["--filter", "@workspace/scripts", "exec", "tsx", testPath], testEnv);
        if (testPath.endsWith("openclaw-chat.test.ts")) {
          for (const sentinel of [
            "OPENCLAW_TEST_GATEWAY_TOKEN_SENTINEL",
            "OPENCLAW_TEST_PRIVATE_PROMPT_SENTINEL",
            "OPENCLAW_TEST_RAW_RESPONSE_SENTINEL",
          ]) {
            assert.equal(result.output.includes(sentinel), false,
              `OpenClaw request logs must not contain sensitive test sentinel: ${sentinel}`);
          }
        }
      }

      phase = "isolated backend CRM and activity tests";
      runCommand("isolated backend workspace tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/workspace.test.ts",
      ], testEnv);
      phase = "isolated Business Scraper API tests";
      runCommand("isolated Business Scraper tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/business-scraper.test.ts",
      ], testEnv);
      console.log("PASS: isolated Business Scraper URL safety, robots, extraction, quota, import deduplication, audit, authentication, and user isolation.");
      phase = "isolated AI diagnostics, API keys, lead inbox, and Integration Hub adapter tests";
      for (const [label, testPath] of [
        ["AI diagnostics tests", "../artifacts/api-server/tests/ai-diagnostics.test.ts"],
        ["AI uncertain-consumption quota tests", "../artifacts/api-server/tests/ai-metering.test.ts"],
        ["API key and webhook event tests", "../artifacts/api-server/tests/ai-platform.test.ts"],
        ["lead inbox tests", "../artifacts/api-server/tests/lead-inbox.test.ts"],
        ["Integration Hub provider adapter tests", "../artifacts/api-server/tests/integration-providers.test.ts"],
      ] as const) {
        runCommand(label, "pnpm", ["--filter", "@workspace/scripts", "exec", "tsx", testPath], testEnv);
      }
      console.log("PASS: AI diagnostic quota/simulation, API key scopes/revocation, lead inbox dedup/conversion, and mocked Integration Hub adapters.");
      phase = "Business Scraper public provider adapter fixtures";
      runCommand("Business Scraper OSM provider fixtures", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/business-search-providers.test.ts",
      ], testEnv);
      console.log("PASS: OpenStreetMap fixtures cover query bounds, User-Agent, normalization, deduplication, rate-limit, timeout, bounded retry, no-results, and stop.");
    } else if (messageEditOnly) {
      phase = "isolated lead inbox message edit tests";
      runCommand("isolated lead inbox message edit tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/lead-inbox.test.ts",
      ], testEnv);
    } else if (activityDeleteOnly) {
      phase = "isolated activity deletion tests";
      runCommand("isolated workspace activity deletion tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/workspace.test.ts",
      ], testEnv);
    } else if (partialClientTimelineOnly) {
      phase = "isolated partial client timeline browser tests";
    } else if (opportunityCycleOnly) {
      phase = "isolated authenticated opportunity lifecycle API tests";
      runCommand("isolated authenticated opportunity lifecycle API tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/auth.test.ts",
      ], testEnv);
    } else if (opportunityUnsavedOnly) {
      phase = "isolated opportunity unsaved-changes browser tests";
    } else if (documentsOnly) {
      phase = "isolated private document API tests";
      runCommand("isolated private document archive tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/documents.test.ts",
      ], testEnv);
    } else if (microsoftOAuthOnly) {
      phase = "isolated Microsoft OAuth route tests";
      runCommand("isolated Microsoft OAuth redirect, scope, callback, and retry tests", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/workspace.test.ts",
      ], testEnv);
    } else if (outlookSyncOnly) {
      phase = "isolated Outlook synchronization and token rotation fixtures";
      for (const testPath of [
        "../artifacts/api-server/tests/outlook-email-sync.test.ts",
        "../artifacts/api-server/tests/integration-providers.test.ts",
        "../artifacts/api-server/tests/workspace.test.ts",
      ]) {
        runCommand("isolated Outlook sync fixtures", "pnpm", [
          "--filter", "@workspace/scripts", "exec", "tsx", testPath,
        ], testEnv);
      }
    }

    if (openClawContextOnly) {
      phase = "isolated prompt test history API and database tests";
      const promptHistoryChecks = runCommand("prompt test history ownership, revisions and durable replay", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/prompt-tests.integration.ts",
      ], { ...testEnv, NODE_OPTIONS: "" });
      for (const line of promptHistoryChecks.output.split(/\r?\n/)) {
        if (line.startsWith("PASS:")) console.log(line);
      }
    }

    const webOrigin = `http://localhost:${webPort}`;
    if (!liveOpenAiOnly) {
      phase = "API startup";
      apiProcess = startProcess("test API", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/src/index.ts",
      ], {
        ...testEnv,
        PORT: String(apiPort),
        NEXTFORM_TEST_WEB_ORIGIN: webOrigin,
      });
      await waitForHttp(`http://127.0.0.1:${apiPort}/api/auth/status`, apiProcess);
    }

    if (!skipBrowserE2E) {
      const usePreview = process.env.NEXTFORM_PREVIEW_BUILD === "1";
      if (usePreview) {
        phase = "production frontend build for isolated preview";
        runCommand("production frontend build", "pnpm", ["--filter", "@workspace/nextform-ai", "run", "build"], {
          ...baseEnv, NODE_ENV: "production", PORT: String(webPort), BASE_PATH: "/",
        });
      }
      phase = "web startup";
      webProcess = startProcess("test Vite server", "pnpm", [
        "--filter", "@workspace/nextform-ai", "exec", "vite",
        ...(usePreview ? ["preview"] : []),
        "--config", "vite.e2e.config.ts",
        "--host", "127.0.0.1",
        "--port", String(webPort),
        "--strictPort",
      ], {
        ...baseEnv,
        NODE_ENV: "development",
        PORT: String(webPort),
        BASE_PATH: "/",
        NEXTFORM_E2E_API_ORIGIN: `http://127.0.0.1:${apiPort}`,
      });
      await waitForHttp(webOrigin, webProcess);
    }

    if (skipBrowserE2E) {
      console.log("SKIPPED: browser suite explicitly omitted; this does not imply a live-provider check.");
    } else {
      phase = "authenticated browser smoke suite";
      await runBrowserSmoke(webOrigin, (step) => { phase = step; }, pgBinDir, databaseUrl, openClawMockTracePath);
      if (outlookSyncOnly) {
        console.log("PASS: focused Outlook synchronization/rotation API fixtures and authenticated IT/ES sync-feedback browser flow; unrelated quick-action flows not run.");
      } else if (routesOnly) {
        console.log("PASS: focused authenticated desktop/mobile route review; unrelated fixture suites not run");
      } else if (process.env.NEXTFORM_TEST_DATA_ONLY === "1") {
        console.log("PASS: authenticated test-data UI scope, CRM/export isolation, single/all cleanup, and Italian/Spanish settings.");
      } else if (messageEditOnly) {
        console.log("PASS: isolated authenticated manual-message edit flow, retry/error handling, and external-message protection.");
      } else if (activityDeleteOnly) {
        console.log("PASS: isolated authenticated activity lifecycle, timeline ordering/navigation, bilingual empty states, and deletion safeguards.");
      } else if (opportunityCycleOnly) {
        console.log("PASS: isolated authenticated opportunity API creation, updates, search, and cross-account reference rejection.");
        console.log("PASS: authenticated opportunity browser create/edit, client linking, stage changes, search, reload, and bilingual feedback.");
      } else if (opportunityUnsavedOnly) {
        console.log("PASS: isolated authenticated opportunity unsaved-changes, confirmation, focus, bilingual, and save-retry flows.");
      } else if (documentsOnly) {
        console.log("PASS: isolated invoice/contract upload, metadata, category/search filters, CRM links, private-file isolation, deletion, reload, and Italian/Spanish archive UI.");
      } else if (agentCrmOnly) {
        console.log("PASS: isolated authenticated agent CRM activity intent, named opportunity, confirmation and persistence.");
      } else if (openClawContextOnly) {
        console.log("PASS: isolated authenticated browser chat over OpenClaw mock, authorized CRM context, permission allowlist, persistence, and foreign-reference rejection.");
      } else if (openClawStatusOnly) {
        console.log("PASS: isolated authenticated OpenClaw status IT/ES, accepted/rejected auth, unreachable/timeout, reload/navigation; no model call.");
      } else if (proposalRecoveryOnly) {
        console.log("PASS: focused authenticated proposal recovery/rejection/restore, conflicts, storage failure and account isolation; unrelated quick-action flows not run.");
      } else {
        console.log("PASS: isolated owner setup and browser login");
        console.log("PASS: all five quick-action modals, validation, keyboard focus, and language persistence");
        console.log("PASS: desktop/mobile sidebar, Settings/Logout access, and responsive Kanban");
        console.log("PASS: API 409 DUPLICATE handling and open-existing links for opportunities and prompts");
        console.log("PASS: manual message editing, optimistic conflict handling, persistence, and external message protection");
        console.log("PASS: authenticated activity API returns 409 for retry and concurrent duplicate submissions");
        console.log("PASS: isolated backend CRM/activity checks, including concurrent duplicate activity submissions");
        console.log("PASS: authenticated document upload through temporary local storage");
        console.log("PASS: authenticated agent chat CRM previews, retry/duplicate handling, and Italian/Spanish UI (test fixtures; no model call)");
        console.log("PASS: acquisition strategy draft recovery, bilingual UI, no-key AI failure, sourced estimates, prompt/project linking, manual opportunity confirmation, and mobile layout");
        console.log("PASS: Business Scraper OSM controls, unavailable-provider retry, retained inputs, URL fallback, bilingual errors, authorized URL validation, and mobile layout; no live search was triggered.");
        console.log("PASS: isolated strategy→scan/candidate→reviewable lead import, direct lead opening, duplicate handling, and user-confirmed opportunity lineage.");
      }
    }

    if (process.env.NEXTFORM_OPENAI_LIVE_TEST !== "1") {
      console.log("NOT RUN: live OpenAI check is opt-in via test:openai:live; no provider request was made.");
    } else if (!openAIKeyConfigured) {
      console.log("NOT RUN: OPENAI_API_KEY is not configured in this workflow environment; no real provider request was made (not a PASS).");
    } else {
      phase = "controlled OpenAI live endpoint test";
      await stopProcess(apiProcess);
      apiProcess = undefined;
      const liveApiPort = await reservePort(allocatedPorts);
      const liveApiOrigin = `http://127.0.0.1:${liveApiPort}`;
      const liveApiEnv: NodeJS.ProcessEnv = {
        ...testEnv,
        PORT: String(liveApiPort),
        NEXTFORM_TEST_WEB_ORIGIN: liveApiOrigin,
      };
      const secretForServer = process.env.OPENAI_API_KEY;
      if (secretForServer) liveApiEnv.OPENAI_API_KEY = secretForServer;
      apiProcess = startProcess("isolated live-provider API", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/src/index.ts",
      ], liveApiEnv);
      await waitForHttp(`${liveApiOrigin}/api/auth/status`, apiProcess);

      const liveTest = runCommand("controlled OpenAI live request", "pnpm", [
        "--filter", "@workspace/scripts", "exec", "tsx", "../artifacts/api-server/tests/openai-live.integration.ts",
      ], {
        ...testEnv,
        NEXTFORM_OPENAI_LIVE_TEST: "1",
        NEXTFORM_OPENAI_TEST_BASE_URL: liveApiOrigin,
      }, true);
      const resultLine = liveTest.output.split(/\r?\n/).reverse().find((line) => line.trim().startsWith("{"));
      let liveSummary: { status?: string; testedAt?: string; errorCode?: string; reason?: string } = {};
      try {
        if (resultLine) liveSummary = JSON.parse(resultLine);
      } catch {
        liveSummary = { status: "failed", errorCode: "LIVE_TEST_RESULT_INVALID" };
      }
      if (liveTest.status === 0 && liveSummary.status === "success") {
        console.log(`PASS: isolated authenticated OpenAI endpoint test (${liveSummary.testedAt ?? "timestamp unavailable"}); prompt Reply OK., 128-token maximum, no CRM writes.`);
      } else if (liveSummary.status === "skipped") {
        console.log(`NOT RUN: OpenAI endpoint test skipped (${liveSummary.reason ?? "configuration unavailable"}); no live result is reported as PASS.`);
      } else {
        const errorCode = /^[A-Z0-9_]{1,80}$/.test(liveSummary.errorCode ?? "")
          ? liveSummary.errorCode
          : "LIVE_TEST_FAILED";
        console.error(`FAIL: isolated authenticated OpenAI endpoint test (${errorCode}); no raw provider response or secret was logged.`);
        process.exitCode = 1;
      }
    }
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    const safeMessage = error instanceof Error ? error.message.slice(0, 180) : "test failed";
    console.error(`FAIL: ${phase} (${errorName}: ${safeMessage}); no test credentials or secret values are displayed.`);
    if (process.env.E2E_DEBUG === "1") {
      const errorMessage = error instanceof Error ? redactLogLine(error.message).slice(0, 500) : "";
      if (errorMessage) console.error(`Sanitized failure detail: ${errorMessage}`);
      const apiTail = apiProcess?.output.split(/\r?\n/).slice(-8).map(redactLogLine).join("\n");
      const webTail = webProcess?.output.split(/\r?\n/).slice(-8).map(redactLogLine).join("\n");
      if (apiTail) console.error(`Sanitized API log tail:\n${apiTail}`);
      if (webTail) console.error(`Sanitized web log tail:\n${webTail}`);
    }
    throw error;
  } finally {
    await stopProcess(webProcess);
    await stopProcess(apiProcess);
    if (pgStarted) {
      const stopped = spawnSync(path.join(pgBinDir, "pg_ctl"), ["-D", pgData, "-m", "immediate", "stop"], {
        cwd: root,
        env: baseEnv,
        stdio: "ignore",
        timeout: 15_000,
      });
      assert.equal(stopped.status, 0, "only the disposable PostgreSQL cluster was stopped");
    }
    assert.equal(path.dirname(tempRoot), os.tmpdir());
    assert.ok(path.basename(tempRoot).startsWith("nextform-quick-actions-e2e-"));
    for (const service of [apiProcess, webProcess]) {
      if (service) assert.ok(service.child.exitCode !== null || service.child.signalCode !== null,
        "own test service terminated before temporary root removal");
    }
    await rm(tempRoot, { recursive: true, force: true });
    await assert.rejects(access(tempRoot));
    console.log("PASS: own API/Vite stopped, disposable PostgreSQL stopped and bounded temporary database/storage root removed");
  }
}

void main().catch(() => {
  process.exitCode = 1;
});
