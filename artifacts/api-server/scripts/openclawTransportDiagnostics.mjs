import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

const records = new Map();
const MAX_RECORDS = 32;
const TTL_MS = 10 * 60_000;
const MAX_LOGGED_ATTEMPTS_PER_MINUTE = 30;
let logWindow = 0;
let loggedAttempts = 0;
const terminalPhases = new Set([
  "response_complete", "http_error", "invalid_response", "timeout", "transport_error",
]);

// Internal only: no public endpoint, tenant identity, URL, payload, token or
// third-party output is accepted. Gateway/provider internals are not observed.
export function startOpenClawTransportDiagnostic({
  kind,
  write = (event) => console.info(JSON.stringify(event)),
} = {}) {
  const now = Date.now();
  for (const [id, record] of records) if (now - record.createdAt > TTL_MS) records.delete(id);
  while (records.size >= MAX_RECORDS) records.delete(records.keys().next().value);
  if (now - logWindow >= 60_000) {
    logWindow = now;
    loggedAttempts = 0;
  }
  const canLog = loggedAttempts++ < MAX_LOGGED_ATTEMPTS_PER_MINUTE;
  const id = randomUUID();
  const started = performance.now();
  const events = [];
  let ended = false;
  let receivedHeaders = false;
  const emit = (phase, status) => {
    const event = {
      event: "openclaw_transport",
      attemptId: id,
      kind: kind === "live_check" ? "live_check" : "app_chat",
      phase,
      at: new Date().toISOString(),
      elapsedMs: Math.min(86_400_000, Math.max(0, Math.round(performance.now() - started))),
      ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}),
      gatewayReceipt: "not_observable",
      providerActivity: "not_observable",
    };
    events.push(event);
    if (canLog) {
      try { write({ ...event }); } catch { /* Diagnostics must never change request behavior. */ }
    }
  };
  records.set(id, { createdAt: now, events });
  emit("attempt_started");
  return {
    id,
    headers(status) {
      if (ended || receivedHeaders) return;
      receivedHeaders = true;
      emit("http_headers_received", status);
    },
    finish(phase) {
      if (ended) return;
      ended = true;
      emit(terminalPhases.has(phase) ? phase : "transport_error");
    },
  };
}

// A caller must already possess the random attempt ID; no list/global dump.
// There is deliberately no HTTP route for these process-local diagnostics.
export function readOpenClawTransportDiagnostic(id) {
  const record = records.get(id);
  if (!record || Date.now() - record.createdAt > TTL_MS) return null;
  return record.events.map(event => ({ ...event }));
}
