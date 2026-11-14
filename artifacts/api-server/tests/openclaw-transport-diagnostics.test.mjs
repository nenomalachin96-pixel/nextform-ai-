import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  startOpenClawTransportDiagnostic,
  readOpenClawTransportDiagnostic,
} from "../scripts/openclawTransportDiagnostics.mjs";

const logs = [];
const start = () => startOpenClawTransportDiagnostic({
  kind: "live_check", write: event => logs.push(event),
});
const phases = trace => readOpenClawTransportDiagnostic(trace.id).map(event => event.phase);
const pending = new Set();
let received = 0;
let lateResponses = 0;
const server = createServer((request, response) => {
  received++;
  const timer = setTimeout(() => {
    pending.delete(timer);
    lateResponses++;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ privateBody: "NEVER_LOG_PROVIDER_COMPLETION" }));
  }, request.url === "/late" ? 100 : 0);
  pending.add(timer);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
try {
  const before = start();
  // A mocked transport timeout before delivery: no server request at all.
  const beforeCount = received;
  try {
    await Promise.reject(new DOMException("NEVER_LOG_SECRET_OR_PROMPT", "TimeoutError"));
  } catch {
    before.finish("timeout");
  }
  assert.equal(received, beforeCount);
  assert.deepEqual(phases(before), ["attempt_started", "timeout"]);

  const success = start();
  const response = await fetch(`${base}/ok`, {
    headers: { Authorization: "Bearer FICTITIOUS_SECRET_DO_NOT_LOG" },
  });
  success.headers(response.status);
  const originalBody = await response.text();
  assert.match(originalBody, /NEVER_LOG_PROVIDER_COMPLETION/);
  success.finish("response_complete");
  assert.deepEqual(phases(success),
    ["attempt_started", "http_headers_received", "response_complete"]);
  console.log("PASS: isolated HTTP response retains body; diagnostics record only local headers and completion");

  const late = start();
  const controller = new AbortController();
  const arrived = once(server, "request");
  const lateRequest = fetch(`${base}/late`, { signal: controller.signal });
  await arrived;
  controller.abort();
  await assert.rejects(lateRequest, error => error.name === "AbortError");
  late.finish("timeout");
  await new Promise(resolve => setTimeout(resolve, 130));
  late.headers(200);
  late.finish("response_complete");
  assert.deepEqual(phases(late), ["attempt_started", "timeout"]);
  assert.ok(lateResponses >= 2, "fixture attempted a late reply after request reached it");
  console.log("PASS: timeout before/after simulated receipt and late reply never imply provider start or success");

  const throwingSink = startOpenClawTransportDiagnostic({
    write() { throw new Error("logging unavailable"); },
  });
  assert.doesNotThrow(() => {
    throwingSink.headers(200);
    throwingSink.finish("response_complete");
  });
  assert.equal(readOpenClawTransportDiagnostic("unrelated-attempt"), null);
  const copy = readOpenClawTransportDiagnostic(success.id);
  copy[0].phase = "changed_by_caller";
  assert.equal(readOpenClawTransportDiagnostic(success.id)[0].phase, "attempt_started");

  for (const event of logs) {
    assert.equal(event.gatewayReceipt, "not_observable");
    assert.equal(event.providerActivity, "not_observable");
    assert.equal(Number.isInteger(event.elapsedMs), true);
  }
  assert.doesNotMatch(JSON.stringify(logs),
    /FICTITIOUS_SECRET|NEVER_LOG|Authorization|127\.0\.0\.1|provider_started|prompt|privateBody/);

  const volumeLogs = [];
  const retained = [];
  for (let i = 0; i < 100; i++) {
    const trace = startOpenClawTransportDiagnostic({
      write: event => volumeLogs.push(event),
    });
    retained.push(trace.id);
    for (let repeat = 0; repeat < 10; repeat++) trace.headers(200);
    trace.finish("response_complete");
    trace.finish("timeout");
  }
  assert.ok(volumeLogs.length <= 90, "at most 30 attempts x 3 events per minute");
  assert.ok(retained.filter(id => readOpenClawTransportDiagnostic(id)).length <= 32);
  assert.equal(readOpenClawTransportDiagnostic(success.id), null, "bounded history evicts old attempts");
  console.log("PASS: secret/content exclusion, separate attempt IDs, bounded memory/logs and sink failure isolation");
} finally {
  for (const timer of pending) clearTimeout(timer);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
