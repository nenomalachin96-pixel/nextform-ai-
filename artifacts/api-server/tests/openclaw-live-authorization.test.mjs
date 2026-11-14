import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { verifyOpenClawLiveModel } from "../scripts/openclawReservedVmPolicy.mjs";
import { READY_AUTHORIZATION_PATH, READY_PROMPT } from "../scripts/openclawLiveAuthorization.mjs";

const realLedgerBefore = await readFile(READY_AUTHORIZATION_PATH, "utf8");
const directory = await mkdtemp(join(tmpdir(), "openclaw-ledger-test-"));
let sequence = 0;
const approved = {
  globalConsumptionState: "available", executionState: "approved",
  prompt: READY_PROMPT, maxOutputTokens: 16,
  automaticRetryAllowed: false, providerFallbackAllowed: false,
};
async function fixture(changes = {}) {
  const path = join(directory, `${sequence++}.json`);
  await writeFile(path, JSON.stringify({ ...approved, ...changes }));
  return path;
}
const base = { authorized: true, token: "fictitious-token-only" };
let calls = 0;
const fakeResponse = () => {
  calls++;
  return Promise.resolve(new Response(JSON.stringify({
    choices: [{ message: { content: "READY" } }],
  }), { status: 200 }));
};
const policyUrl = new URL("../scripts/openclawReservedVmPolicy.mjs", import.meta.url).href;
// Separate OS processes compete for exactly the same temporary ledger.
function child(path, expectBlocked = false) {
  const program = `
    import { verifyOpenClawLiveModel } from ${JSON.stringify(policyUrl)};
    try {
      await verifyOpenClawLiveModel({
        authorized:true, token:"fake", authorizationPath:process.argv[1],
        fetchImpl:async()=> {
          console.log("MOCK_SEND");
          await new Promise(r=>setTimeout(r,100));
          return new Response(JSON.stringify({choices:[{message:{content:"READY"}}]}));
        }
      });
      console.log("COMPLETED");
    } catch(e) {
      if(!/^OPENCLAW_LIVE_AUTHORIZATION_(BLOCKED|LOCKED)$/.test(e.message)) process.exitCode=1;
      else console.log("BLOCKED");
    }`;
  return new Promise((resolve, reject) => {
    const process = spawn(globalThis.process.execPath,
      ["--input-type=module", "-e", program, path], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    process.stdout.on("data", data => { output += data; });
    process.once("error", reject);
    process.once("close", code => {
      try {
        assert.equal(code, 0);
        if (expectBlocked) assert.equal(output.trim(), "BLOCKED");
        resolve(output);
      } catch (error) { reject(error); }
    });
  });
}
try {
  for (const state of ["unknown", "consumed", "in_progress", null]) {
    const path = await fixture({ globalConsumptionState: state });
    const before = await readFile(path, "utf8");
    await assert.rejects(verifyOpenClawLiveModel({
      ...base, authorizationPath: path, fetchImpl: fakeResponse,
    }), /AUTHORIZATION_BLOCKED/);
    assert.equal(await readFile(path, "utf8"), before);
  }
  const missing = join(directory, "absent.json");
  await assert.rejects(verifyOpenClawLiveModel({
    ...base, authorizationPath: missing, fetchImpl: fakeResponse,
  }), /AUTHORIZATION_BLOCKED/);
  const corrupt = await fixture();
  await writeFile(corrupt, "not-json");
  await assert.rejects(verifyOpenClawLiveModel({
    ...base, authorizationPath: corrupt, fetchImpl: fakeResponse,
  }), /AUTHORIZATION_BLOCKED/);
  assert.equal(calls, 0);
  console.log("PASS: unknown/consumed/pending, missing and corrupt ledgers block before any fetch");

  const concurrent = await fixture();
  const results = await Promise.all(Array.from({ length: 4 }, () => child(concurrent)));
  assert.equal(results.filter(result => result.includes("MOCK_SEND")).length, 1);
  assert.equal(results.filter(result => result.includes("COMPLETED")).length, 1);
  await child(concurrent, true);
  const completed = JSON.parse(await readFile(concurrent, "utf8"));
  assert.equal(completed.globalConsumptionState, "consumed");
  assert.equal(completed.executionState, "completed");
  console.log("PASS: concurrent processes send once; a fresh process cannot reuse consumed approval");

  // Timeout can happen before the provider receives anything or after it acts.
  for (const remoteCreated of [false, true]) {
    const path = await fixture();
    let remotelyAccepted = false;
    const report = await verifyOpenClawLiveModel({
      ...base, authorizationPath: path,
      fetchImpl: async (_url, init) => {
        const ledger = JSON.parse(await readFile(path, "utf8"));
        assert.equal(ledger.globalConsumptionState, "consumed");
        assert.equal(ledger.executionState, "in_progress");
        const body = JSON.parse(init.body);
        assert.equal(body.messages[0].content, READY_PROMPT);
        assert.equal(body.max_tokens, 16);
        assert.equal(body.tools, undefined);
        assert.equal(body.messages.length, 1);
        remotelyAccepted = remoteCreated;
        throw new DOMException("sensitive provider detail must not persist", "TimeoutError");
      },
    });
    assert.equal(remotelyAccepted, remoteCreated);
    assert.equal(report.errorCode, "OPENCLAW_TIMEOUT");
    const persisted = await readFile(path, "utf8");
    assert.equal(JSON.parse(persisted).executionState, "uncertain");
    assert.doesNotMatch(persisted, /fictitious-token|sensitive provider/);
    await child(path, true);
  }
  console.log("PASS: timeout before/after remote acceptance consumes approval with no retry, including after restart");

  const interrupted = await fixture({
    globalConsumptionState: "consumed", executionState: "in_progress",
  });
  await child(interrupted, true);
  const staleLock = await fixture();
  await writeFile(`${staleLock}.lock`, "");
  await child(staleLock, true);
  console.log("PASS: interrupted operation and stale lock fail closed without automatic recovery");

  const writeFailure = await fixture();
  // A leftover exclusive temporary file makes durable claim fail before fetch.
  await writeFile(`${writeFailure}.lock.pending`, "");
  await assert.rejects(verifyOpenClawLiveModel({
    ...base, authorizationPath: writeFailure, fetchImpl: fakeResponse,
  }), /AUTHORIZATION_STORAGE_FAILED/);
  assert.equal(calls, 0);
  await child(writeFailure, true);
  console.log("PASS: persistence failure prevents dispatch and leaves a blocking lock");
} finally {
  await rm(directory, { recursive: true, force: true });
  assert.equal(await readFile(READY_AUTHORIZATION_PATH, "utf8"), realLedgerBefore,
    "the real authorization must remain byte-for-byte unchanged");
}
