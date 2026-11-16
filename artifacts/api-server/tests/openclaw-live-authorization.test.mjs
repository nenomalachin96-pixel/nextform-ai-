import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { READY_AUTHORIZATION_PATH, READY_PROMPT, claimReadyAuthorization } from "../scripts/openclawLiveAuthorization.mjs";

const historicalPaths = [
  READY_AUTHORIZATION_PATH,
  new URL("../../../docs/openclaw-ready-consent-2-20261114.json", import.meta.url),
  new URL("../../../docs/openclaw-ready-consent-2-20261114-result.json", import.meta.url),
];
// Sanitized source exports deliberately omit internal authorization records.
// Preserve any existing record, including absence; never manufacture consent.
async function historicalRecord(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}
const historicalBefore = await Promise.all(historicalPaths.map(historicalRecord));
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
assert.equal(READY_PROMPT, "Reply with exactly the word READY");
// Test the durable primitive independently of the now-blocked live executor.
// The callback returns/throws fixture values; it performs no HTTP or inference.
async function exerciseLedger({ authorizationPath, result }) {
  const finish = await claimReadyAuthorization(authorizationPath);
  let report;
  try {
    report = await result();
    return report;
  } finally {
    await finish(report);
  }
}
let calls = 0;
const fakeResult = () => {
  calls++;
  return Promise.resolve({ status: "passed", httpStatus: 200 });
};
const ledgerUrl = new URL("../scripts/openclawLiveAuthorization.mjs", import.meta.url).href;
// Separate OS processes compete for exactly the same temporary ledger.
function child(path, expectBlocked = false) {
  const program = `
    import { claimReadyAuthorization } from ${JSON.stringify(ledgerUrl)};
    try {
      const finish = await claimReadyAuthorization(process.argv[1]);
      console.log("MOCK_CLAIM");
      await new Promise(r=>setTimeout(r,100));
      await finish({status:"passed",httpStatus:200});
      console.log("COMPLETED");
    } catch(e) {
      if(!/^OPENCLAW_LIVE_AUTHORIZATION_(BLOCKED|LOCKED)$/.test(e.message)) process.exitCode=1;
      else console.log("BLOCKED");
    }`;
  return new Promise((resolve, reject) => {
    const process = spawn(globalThis.process.execPath,
      ["--input-type=module", "-e", program, path], {
        env: { NODE_ENV: "test", HOME: directory },
        stdio: ["ignore", "pipe", "pipe"],
      });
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
    await assert.rejects(exerciseLedger({
      authorizationPath: path, result: fakeResult,
    }), /AUTHORIZATION_BLOCKED/);
    assert.equal(await readFile(path, "utf8"), before);
  }
  const missing = join(directory, "absent.json");
  await assert.rejects(exerciseLedger({
    authorizationPath: missing, result: fakeResult,
  }), /AUTHORIZATION_BLOCKED/);
  const corrupt = await fixture();
  await writeFile(corrupt, "not-json");
  await assert.rejects(exerciseLedger({
    authorizationPath: corrupt, result: fakeResult,
  }), /AUTHORIZATION_BLOCKED/);
  assert.equal(calls, 0);
  console.log("PASS: unknown/consumed/pending, missing and corrupt ledgers block fixture work");

  const concurrent = await fixture();
  const results = await Promise.all(Array.from({ length: 4 }, () => child(concurrent)));
  assert.equal(results.filter(result => result.includes("MOCK_CLAIM")).length, 1);
  assert.equal(results.filter(result => result.includes("COMPLETED")).length, 1);
  await child(concurrent, true);
  const completed = JSON.parse(await readFile(concurrent, "utf8"));
  assert.equal(completed.globalConsumptionState, "consumed");
  assert.equal(completed.executionState, "completed");
  console.log("PASS: atomic primitive claims once across processes; fresh process cannot reuse approval (no network)");

  // Timeout can happen before the provider receives anything or after it acts.
  for (const remoteCreated of [false, true]) {
    const path = await fixture();
    let remotelyAccepted = false;
    await assert.rejects(exerciseLedger({
      authorizationPath: path,
      result: async () => {
        const ledger = JSON.parse(await readFile(path, "utf8"));
        assert.equal(ledger.globalConsumptionState, "consumed");
        assert.equal(ledger.executionState, "in_progress");
        remotelyAccepted = remoteCreated;
        throw new DOMException("sensitive provider detail must not persist", "TimeoutError");
      },
    }), { name: "TimeoutError" });
    assert.equal(remotelyAccepted, remoteCreated);
    const persisted = await readFile(path, "utf8");
    assert.equal(JSON.parse(persisted).executionState, "uncertain");
    assert.doesNotMatch(persisted, /fictitious-token|sensitive provider/);
    await child(path, true);
  }
  console.log("PASS: simulated uncertain outcomes remain consumed after restart; no inference dispatched");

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
  await assert.rejects(exerciseLedger({
    authorizationPath: writeFailure, result: fakeResult,
  }), /AUTHORIZATION_STORAGE_FAILED/);
  assert.equal(calls, 0);
  await child(writeFailure, true);
  console.log("PASS: persistence failure prevents dispatch and leaves a blocking lock");
} finally {
  await rm(directory, { recursive: true, force: true });
  for (const [index, path] of historicalPaths.entries()) {
    assert.equal(await historicalRecord(path), historicalBefore[index],
      "historical authorizations/results must remain byte-for-byte unchanged");
  }
}
