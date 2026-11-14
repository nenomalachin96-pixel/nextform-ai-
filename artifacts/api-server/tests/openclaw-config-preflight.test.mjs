import assert from "node:assert/strict";
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// A copy of the actual runner, fake CLI and fake API, with a minimal synthetic
// environment. No installed Gateway, listener, provider, worker or real token.
const root = await mkdtemp(join(tmpdir(), "openclaw-config-preflight-"));
try {
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "dist"));
  await mkdir(join(root, "node_modules/openclaw"), { recursive: true });
  for (const file of [
    "run-reserved-vm.mjs", "openclawReservedVmPolicy.mjs",
    "openclawLiveAuthorization.mjs", "openclawTransportDiagnostics.mjs",
  ]) await copyFile(new URL(`../scripts/${file}`, import.meta.url), join(root, "scripts", file));
  await writeFile(join(root, "node_modules/openclaw/package.json"),
    JSON.stringify({ name: "openclaw", type: "module", exports: { "./cli-entry": "./fake.mjs" } }));
  const marker = join(root, "gateway-was-invoked");
  await writeFile(join(root, "node_modules/openclaw/fake.mjs"),
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'unexpected'); process.exit(78);`);
  await writeFile(join(root, "dist/index.mjs"), "setTimeout(() => process.exit(0), 100);");
  const current = JSON.parse(await readFile(new URL("../openclaw.reserved-vm.json", import.meta.url), "utf8"));
  const run = (args) => spawnSync(process.execPath, [join(root, "scripts/run-reserved-vm.mjs"), ...args], {
    cwd: root,
    env: { NODE_ENV: "test", HOME: root, OPENCLAW_GATEWAY_TOKEN: "fictitious-test-token" },
    encoding: "utf8", timeout: 5_000,
  });
  const configPath = join(root, "openclaw.reserved-vm.json");
  await writeFile(configPath, JSON.stringify(current));
  const valid = run(["--check"]);
  assert.equal(valid.status, 0, valid.stderr);
  const report = JSON.parse(valid.stdout);
  assert.equal(report.gatewayConfigValid, true);
  assert.equal(report.tokenInspected, false);

  for (const enabled of [false, null, "true"]) {
    const config = structuredClone(current);
    config.gateway.http.endpoints.chatCompletions.enabled = enabled;
    await writeFile(configPath, JSON.stringify(config));
    const preflight = run(["--check"]);
    assert.equal(preflight.status, 1);
    assert.ok(JSON.parse(preflight.stdout).blockers.includes("gateway_config_invalid"));
  }
  // The normal startup path, not just --check, must use the same validator.
  const startup = run([]);
  assert.equal(startup.signal, null);
  assert.equal(startup.status, 1); // fake API exits; runner must not hide it.
  const events = startup.stdout.trim().split("\n").map(line => JSON.parse(line));
  assert.ok(events.some(event => event.event === "gateway_start_stopped"
    && event.reason === "gateway_config_invalid"));
  assert.equal(events.some(event => event.event === "gateway_started"), false);
  await assert.rejects(access(marker));
  console.log("PASS: actual runner preflight and normal startup reject invalid chat config before invoking the fixture CLI");
} finally {
  await rm(root, { recursive: true, force: true });
}
