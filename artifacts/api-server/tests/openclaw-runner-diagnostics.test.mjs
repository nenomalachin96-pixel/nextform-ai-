import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Actual runner and OS signals; only the fixed port in the copied policy is
// redirected to an ephemeral fixture. No installed CLI/API or inherited env.
const token = "fictitious-runner-diagnostic-token";
const requests = [];
let rejectToken = false;
const server = createServer(async (req, res) => {
  requests.push({ method: req.method, path: req.url, authorized: req.headers.authorization === `Bearer ${token}` });
  await delay(100); // keep a check in flight while repeated signals arrive
  res.setHeader("Content-Type", "application/json");
  if (rejectToken) { res.writeHead(401); res.end('{"error":"unauthorized"}'); return; }
  res.end(req.url === "/v1/models" ? '{"data":[{"id":"openclaw/default"}]}' : '{"status":"live"}');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const root = await mkdtemp(join(tmpdir(), "openclaw-runner-signals-"));
const children = new Set();
async function until(predicate, label) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, `Timed out: ${label}`);
    await delay(20);
  }
}
try {
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "dist"));
  await mkdir(join(root, "node_modules/openclaw"), { recursive: true });
  for (const file of ["run-reserved-vm.mjs", "openclawLiveAuthorization.mjs", "openclawTransportDiagnostics.mjs"]) {
    await copyFile(new URL(`../scripts/${file}`, import.meta.url), join(root, "scripts", file));
  }
  const policy = await readFile(new URL("../scripts/openclawReservedVmPolicy.mjs", import.meta.url), "utf8");
  const declaration = "export const OPENCLAW_RESERVED_PORT = 18789;";
  assert.equal(policy.split(declaration).length, 2);
  await writeFile(join(root, "scripts/openclawReservedVmPolicy.mjs"),
    policy.replace(declaration, `export const OPENCLAW_RESERVED_PORT = ${port};`));
  // Validator still requires the copied policy's port.
  const config = JSON.parse(await readFile(new URL("../openclaw.reserved-vm.json", import.meta.url), "utf8"));
  config.gateway.port = port;
  await writeFile(join(root, "openclaw.reserved-vm.json"), JSON.stringify(config));
  await writeFile(join(root, "node_modules/openclaw/package.json"),
    '{"name":"openclaw","type":"module","exports":{"./cli-entry":"./fake.mjs"}}');
  await writeFile(join(root, "node_modules/openclaw/fake.mjs"), "setInterval(()=>{},1000);");
  await writeFile(join(root, "dist/index.mjs"), "setInterval(()=>{},1000);");

  async function scenario(authorized, denied = false) {
    requests.length = 0;
    rejectToken = denied;
    let output = "";
    const child = spawn(process.execPath, [join(root, "scripts/run-reserved-vm.mjs")], {
      cwd: root,
      env: { NODE_ENV: "test", HOME: root, OPENCLAW_GATEWAY_TOKEN: token,
        ...(authorized ? { OPENCLAW_ALLOW_AUTHENTICATED_CATALOG_CHECK: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    const closed = new Promise(resolve => child.once("close", resolve));
    child.stdout.on("data", data => { output += data; });
    child.stderr.on("data", data => { output += data; });
    await until(() => output.includes('"event":"gateway_started"'), "fixture startup");
    const startupPolicy = output.trim().split("\n").map(line => JSON.parse(line))
      .find(line => line.event === "runtime_safety_policy_loaded");
    assert.equal(startupPolicy.policy, "OPENCLAW_LIVE_CONTRACT_UNSUPPORTED");
    assert.equal(startupPolicy.liveModelCheckSupported, false);
    assert.equal(startupPolicy.liveOptInEnabled, false);
    assert.equal(requests.length, 0, "startup must not perform diagnostics");
    child.kill("SIGUSR1");
    await until(() => authorized ? requests.length === 1 : output.includes("explicit_authorization_required"), "first trigger");
    child.kill("SIGUSR1");
    if (authorized) {
      await until(() => output.includes("already_running"), "overlapping trigger is suppressed");
      await until(() => output.includes('"event":"gateway_readonly_check"'), "check completes");
      assert.deepEqual(requests.map(r => [r.method, r.path]), [["GET", "/health"], ["GET", "/v1/models"]]);
      assert.ok(requests.every(r => r.authorized));
      if (denied) assert.ok(output.includes("OPENCLAW_AUTH_FAILED"));
      child.kill("SIGUSR1");
      await until(() => requests.length === 4, "later read-only trigger");
    } else {
      await delay(150);
      assert.equal(requests.length, 0);
    }
    child.kill("SIGTERM");
    await closed;
    children.delete(child);
    const count = requests.length;
    await delay(150);
    assert.equal(requests.length, count, "no requests after shutdown");
    assert.ok(requests.every(r => r.method === "GET" && ["/health", "/v1/models"].includes(r.path)));
    assert.equal(output.includes(token), false, "fake token must not appear in either output stream");
  }
  await scenario(false);
  await scenario(true);
  await scenario(true, true);
  // Opt-in grants consent, not a nonexistent single-provider-send capability.
  // Restart a real runner process with only a fake CLI/API, then repeat SIGUSR2.
  // No GET or POST may reach even the isolated loopback server.
  for (let restart = 0; restart < 2; restart++) {
    requests.length = 0;
    let output = "";
    const child = spawn(process.execPath, [join(root, "scripts/run-reserved-vm.mjs")], {
      cwd: root,
      env: {
        NODE_ENV: "test", HOME: root, OPENCLAW_GATEWAY_TOKEN: token,
        OPENCLAW_ALLOW_LIVE_MODEL_CHECK: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    const closed = new Promise(resolve => child.once("close", resolve));
    child.stdout.on("data", data => { output += data; });
    child.stderr.on("data", data => { output += data; });
    await until(() => output.includes('"event":"gateway_started"'), "live-flag fixture startup");
    assert.equal(requests.length, 0);
    child.kill("SIGUSR2");
    await until(() => output.includes("OPENCLAW_LIVE_CONTRACT_UNSUPPORTED"), "contract rejection");
    for (let repeat = 0; repeat < 3; repeat++) {
      child.kill("SIGUSR2");
      await delay(30);
    }
    await until(() => output.includes("check_already_handled"), "repeated live trigger rejected");
    assert.equal(requests.length, 0, "flag and repeated triggers cannot dispatch any request");
    const report = output.trim().split("\n").map(line => JSON.parse(line))
      .find(event => event.event === "gateway_live_model_check");
    assert.equal(report.status, "blocked");
    assert.equal(report.attempted, false);
    assert.equal(report.clientHttpAttempts, 0);
    assert.equal(report.providerRequestCount, null);
    assert.equal(report.outputBudget.totalExecutionLimitGuaranteed, false);
    assert.equal(output.includes("authorization_already_used"), false,
      "handling a blocked diagnostic must not claim it consumed a consent");
    assert.equal(output.includes(token), false);
    child.kill("SIGTERM");
    await closed;
    children.delete(child);
    await delay(30);
    assert.equal(requests.length, 0, "shutdown cannot dispatch a deferred check");
  }
  console.log("PASS: live opt-in, repeated SIGUSR2 and runner restart remain blocked before any HTTP");
  // Also exercise the real supervisor's crash/backoff boundary without the
  // installed runtime. API fixture stays alive while the fake CLI fails once.
  await writeFile(join(root, "node_modules/openclaw/fake.mjs"), `
    import { existsSync, writeFileSync } from "node:fs";
    const marker = ${JSON.stringify(join(root, "crashed-once"))};
    if (!existsSync(marker)) { writeFileSync(marker, "fixture"); process.exit(1); }
    setInterval(()=>{},1000);
  `);
  let restartOutput = "";
  const restarting = spawn(process.execPath, [join(root, "scripts/run-reserved-vm.mjs")], {
    cwd: root,
    env: { NODE_ENV: "test", HOME: root, OPENCLAW_GATEWAY_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(restarting);
  const restartClosed = new Promise(resolve => restarting.once("close", resolve));
  restarting.stdout.on("data", data => { restartOutput += data; });
  restarting.stderr.on("data", data => { restartOutput += data; });
  await until(() => restartOutput.split('"event":"gateway_started"').length === 3, "fake CLI restarts once");
  const events = restartOutput.trim().split("\n").map(line => JSON.parse(line));
  const scheduled = events.find(event => event.event === "gateway_restart_scheduled");
  const starts = events.filter(event => event.event === "gateway_started");
  assert.equal(scheduled.delayMs, 1000);
  assert.ok(Date.parse(starts[1].at) - Date.parse(starts[0].at) >= 950);
  assert.equal(events.some(event => event.event === "api_stopped"), false);
  assert.equal(restartOutput.includes(token), false);
  restarting.kill("SIGTERM");
  await restartClosed;
  children.delete(restarting);
  console.log("PASS: runner startup, unauthorized/repeated signals, authenticated GET-only catalog, auth rejection and shutdown; no completions or token output");
  console.log("PASS: real supervisor restarts a crashed fake CLI with one-second backoff without stopping fake API");
} finally {
  for (const child of children) child.kill("SIGTERM");
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
