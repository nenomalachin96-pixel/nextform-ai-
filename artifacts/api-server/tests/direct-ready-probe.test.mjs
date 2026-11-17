import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, mkdir, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DIRECT_READY_SCOPE, DIRECT_READY_MODEL, runDirectReadyProbe } from "../scripts/directReadyProbe.mjs";
import { READY_PROMPT } from "../scripts/openclawLiveAuthorization.mjs";

const directory = await mkdtemp(join(tmpdir(), "nextform-direct-ready-test-"));
const sourceCommit = "a".repeat(40);
let calls = 0;
async function fixture(changes = {}) {
  const path = join(directory, `${randomUUID()}.json`);
  const approvedAt = new Date(Date.now() - 1000).toISOString();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  await writeFile(path, JSON.stringify({
    scope: DIRECT_READY_SCOPE, sourceCommit, provider: "openai", model: DIRECT_READY_MODEL,
    endpoint: "https://api.openai.com/v1/chat/completions", reasoningEffort: "none",
    authorizationId: randomUUID(), approvedAt, expiresAt,
    globalConsumptionState: "available", executionState: "approved",
    prompt: READY_PROMPT, maxOutputTokens: 16, automaticRetryAllowed: false,
    providerFallbackAllowed: false, ...changes,
  }));
  return path;
}
async function complete(input) {
  assert.equal(input.model, "gpt-6-luna");
  assert.equal(input.maxTokens, 16);
  assert.deepEqual(input.messages, [{ role: "user", content: "Reply with exactly the word READY" }]);
  input.onProviderRequest();
  calls++;
  return { content: "READY", inputTokens: 8, outputTokens: 1 };
}
try {
  const disabled = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/runDirectReadyProbe.mjs", import.meta.url))], {
    env: { NODE_ENV: "test" }, encoding: "utf8",
  });
  assert.equal(disabled.status, 1);
  assert.deepEqual(JSON.parse(disabled.stdout), {
    status: "blocked", requestAttempts: 0, errorCode: "DIRECT_READY_NOT_ENABLED",
  }, "the executable is inert without an explicit opt-in and creates no approval");
  const unreviewedScripts = join(directory, "artifacts/api-server/scripts");
  await mkdir(unreviewedScripts, { recursive: true });
  for (const name of ["runDirectReadyProbe.mjs", "directReadyProbe.mjs", "openclawLiveAuthorization.mjs"]) {
    await copyFile(new URL(`../scripts/${name}`, import.meta.url), join(unreviewedScripts, name));
  }
  const unreviewed = spawnSync(process.execPath, [join(unreviewedScripts, "runDirectReadyProbe.mjs"), "--execute"], {
    env: { NODE_ENV: "test", NEXTFORM_DIRECT_OPENAI_READY_APPROVED: "1",
      OPENAI_API_KEY: "fictitious-not-a-real-key", GIT_CEILING_DIRECTORIES: directory }, encoding: "utf8",
  });
  assert.equal(unreviewed.status, 1);
  assert.deepEqual(JSON.parse(unreviewed.stdout), {
    status: "blocked", requestAttempts: 0, errorCode: "DIRECT_READY_SOURCE_NOT_REVIEWED",
  }, "an opt-in flag alone cannot execute an unreviewed or untracked probe");
  for (const changes of [
    { scope: "historical-openclaw" }, { sourceCommit: "b".repeat(40) },
    { model: "gpt-4o-mini" }, { expiresAt: new Date(0).toISOString() },
    { providerFallbackAllowed: true }, { maxOutputTokens: 128 },
  ]) {
    const authorizationPath = await fixture(changes);
    const before = await readFile(authorizationPath, "utf8");
    assert.equal((await runDirectReadyProbe({ authorizationPath, sourceCommit, complete })).status, "blocked");
    assert.equal(await readFile(authorizationPath, "utf8"), before);
  }
  assert.equal(calls, 0, "invalid, expired or differently scoped approval never dispatches");
  const authorizationPath = await fixture();
  const results = await Promise.all(Array.from({ length: 5 }, () => runDirectReadyProbe({ authorizationPath, sourceCommit, complete })));
  assert.equal(results.filter(result => result.status === "passed").length, 1);
  assert.equal(calls, 1, "concurrent callers share one durable request allowance");
  assert.equal((await runDirectReadyProbe({ authorizationPath, sourceCommit, complete })).status, "blocked");
  assert.equal(calls, 1, "a later invocation cannot reuse consumed approval");
  const timeoutPath = await fixture();
  const timeout = await runDirectReadyProbe({ authorizationPath: timeoutPath, sourceCommit, complete: async input => {
    input.onProviderRequest(); calls++;
    const persisted = JSON.parse(await readFile(timeoutPath, "utf8"));
    assert.equal(persisted.globalConsumptionState, "consumed", "durability precedes network dispatch");
    throw Object.assign(new Error("private transport detail must not escape"), { code: "AI_TIMEOUT" });
  } });
  assert.equal(timeout.status, "uncertain");
  assert.equal(timeout.errorCode, "AI_TIMEOUT");
  assert.ok(!JSON.stringify(timeout).includes("private transport"));
  assert.equal((await runDirectReadyProbe({ authorizationPath: timeoutPath, sourceCommit, complete })).status, "blocked");
  assert.equal(calls, 2, "timeout never retries or replenishes approval");
  assert.equal(JSON.parse(await readFile(timeoutPath, "utf8")).executionState, "uncertain");
  const twicePath = await fixture();
  const twice = await runDirectReadyProbe({ authorizationPath: twicePath, sourceCommit, complete: async input => {
    input.onProviderRequest(); calls++;
    input.onProviderRequest(); calls++;
  } });
  assert.equal(twice.status, "uncertain");
  assert.equal(twice.requestAttempts, 1);
  assert.equal(calls, 3, "the dispatch guard prevents a second attempt before it starts");
  console.log("PASS: direct READY scope, reviewed commit, expiry, durable single-use, concurrency, timeout and sanitized reporting; only synthetic callbacks");
} finally {
  await rm(directory, { recursive: true, force: true });
}
