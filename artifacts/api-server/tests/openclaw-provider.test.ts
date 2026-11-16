import assert from "node:assert/strict";
import { logger } from "../src/lib/logger";
import { readOpenClawTransportDiagnostic } from "../scripts/openclawTransportDiagnostics.mjs";
import { completeWithOpenClaw, OPENCLAW_CHAT_TIMEOUT_MS } from "../src/lib/openclawProvider";

const originalFetch = globalThis.fetch;
const originalAbortSignalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
const originalLocalMode = process.env.OPENCLAW_GATEWAY_LOCAL_MODE;
const originalGatewayUrl = process.env.OPENCLAW_GATEWAY_URL;
const originalGatewayToken = process.env.OPENCLAW_GATEWAY_TOKEN;

const diagnosticEvents: { attemptId: string; phase: string; providerActivity: string }[] = [];
const originalInfo = logger.info;
logger.info = ((event: unknown) => {
  if (event && typeof event === "object" && "event" in event
    && event.event === "openclaw_transport") {
    diagnosticEvents.push(event as typeof diagnosticEvents[number]);
  }
}) as typeof logger.info;
try {
  process.env.OPENCLAW_GATEWAY_LOCAL_MODE = "1";
  delete process.env.OPENCLAW_GATEWAY_URL;
  process.env.OPENCLAW_GATEWAY_TOKEN = "unit-test-only-gateway-token";

  let appliedTimeoutMs: number | undefined;
  let timeoutController: AbortController | undefined;
  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    value: (milliseconds: number) => {
      appliedTimeoutMs = milliseconds;
      timeoutController = new AbortController();
      return timeoutController.signal;
    },
  });
  assert.equal(OPENCLAW_CHAT_TIMEOUT_MS, 60_000);

  let requestCount = 0;
  globalThis.fetch = async (input, init) => {
    requestCount += 1;
    assert.equal(String(input), "http://127.0.0.1:18789/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer unit-test-only-gateway-token");
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.model, "openclaw/default");
    assert.equal(payload.model === "openai/gpt-6-luna", false);
    assert.equal(payload.max_tokens, 32);
    assert.equal(payload.stream, false);
    assert.ok(init?.signal instanceof AbortSignal);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "mock response" } }],
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const reply = await completeWithOpenClaw(
    [{ role: "user", content: "Isolated provider contract test." }],
    32,
  );
  assert.equal(reply, "mock response");
  assert.equal(requestCount, 1);
  assert.equal(appliedTimeoutMs, OPENCLAW_CHAT_TIMEOUT_MS);
  console.log("PASS: application OpenClaw client sends openclaw/default with internal loopback auth");

  for (const malformed of [null, true, [], "private payload", { choices: null },
    { choices: {} }, { choices: [null] }, { choices: [{ message: null }] }]) {
    let malformedRequests = 0;
    globalThis.fetch = async () => {
      malformedRequests++;
      return new Response(JSON.stringify(malformed), { status: 200 });
    };
    await assert.rejects(
      () => completeWithOpenClaw([{ role: "user", content: "Malformed fixture." }], 32),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "OPENCLAW_INVALID_RESPONSE");
        assert.equal((error as Error).message, "OPENCLAW_INVALID_RESPONSE");
        return true;
      },
    );
    assert.equal(malformedRequests, 1, "invalid responses must not trigger another request");
  }
  console.log("PASS: malformed Gateway envelopes return sanitized errors without retries");

  let resolveSlowResponse: ((response: Response) => void) | undefined;
  globalThis.fetch = async (_input, init) => {
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(init.signal.aborted, false);
    return await new Promise<Response>((resolve) => {
      resolveSlowResponse = resolve;
    });
  };
  const slowReplyPromise = completeWithOpenClaw(
    [{ role: "user", content: "Controlled response before timeout." }],
    32,
  );
  assert.equal(appliedTimeoutMs, OPENCLAW_CHAT_TIMEOUT_MS);
  assert.ok(resolveSlowResponse, "the delayed provider response is pending");
  assert.equal(timeoutController?.signal.aborted, false,
    "a response arriving before the controlled deadline is not aborted");
  resolveSlowResponse(new Response(JSON.stringify({
    choices: [{ message: { content: "slow but valid response" } }],
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  assert.equal(await slowReplyPromise, "slow but valid response");
  console.log("PASS: a delayed response that arrives before the 60-second deadline succeeds");

  let timeoutSignal: AbortSignal | undefined;
  globalThis.fetch = async (_input, init) => {
    timeoutSignal = init?.signal ?? undefined;
    return await new Promise<Response>((_resolve, reject) => {
      timeoutSignal?.addEventListener("abort", () => {
        reject(Object.assign(new Error("simulated timeout"), { name: "TimeoutError" }));
      }, { once: true });
    });
  };
  const timedOutReply = completeWithOpenClaw(
    [{ role: "user", content: "Controlled response beyond timeout." }],
    32,
  );
  assert.equal(appliedTimeoutMs, OPENCLAW_CHAT_TIMEOUT_MS);
  assert.ok(timeoutSignal instanceof AbortSignal);
  timeoutController?.abort();
  await assert.rejects(
    () => timedOutReply,
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "OPENCLAW_TIMEOUT");
      assert.equal((error as Error).message, "OPENCLAW_TIMEOUT");
      return true;
    },
  );
  console.log("PASS: a response beyond the controlled deadline becomes OPENCLAW_TIMEOUT");

  globalThis.fetch = async () => new Response(JSON.stringify({
    error: {
      code: "incomplete_result",
      message: "The model reached its output token limit before generating an answer.",
    },
  }), {
    status: 500,
    headers: { "Content-Type": "application/json" },
  });
  await assert.rejects(
    () => completeWithOpenClaw([{ role: "user", content: "Short test." }], 1024),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "OPENCLAW_OUTPUT_LIMIT");
      assert.equal((error as Error).message, "OPENCLAW_OUTPUT_LIMIT");
      return true;
    },
  );
  console.log("PASS: OpenClaw output-limit errors are categorized without exposing provider text");

  globalThis.fetch = async () => {
    throw new DOMException("Sensitive upstream detail", "TimeoutError");
  };
  await assert.rejects(
    () => completeWithOpenClaw([{ role: "user", content: "Timeout fixture." }], 1024),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, "OPENCLAW_TIMEOUT");
      assert.equal((error as Error).message, "OPENCLAW_TIMEOUT");
      assert.doesNotMatch((error as Error).message, /Sensitive upstream detail/);
      return true;
    },
  );
  assert.equal(appliedTimeoutMs, OPENCLAW_CHAT_TIMEOUT_MS);
  console.log("PASS: timed-out Gateway calls map to OPENCLAW_TIMEOUT with the bounded 60-second timeout");
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.error(new DOMException("PRIVATE_BODY_DETAIL", "TimeoutError"));
    },
  }), { status: 200 });
  await assert.rejects(
    () => completeWithOpenClaw([{ role: "user", content: "PRIVATE_BODY_PROMPT" }], 16),
    (error: unknown) => (error as { code?: string }).code === "OPENCLAW_INVALID_RESPONSE",
  );
  const bodyTimeoutId = diagnosticEvents.at(-1)!.attemptId;
  assert.deepEqual(readOpenClawTransportDiagnostic(bodyTimeoutId)!.map(event => event.phase),
    ["attempt_started", "http_headers_received", "timeout"]);
  console.log("PASS: body timeout after headers is observable without changing the existing client error contract");
  assert.ok(diagnosticEvents.some(event => event.phase === "http_headers_received"));
  assert.ok(diagnosticEvents.some(event => event.phase === "response_complete"));
  assert.ok(diagnosticEvents.some(event => event.phase === "timeout"));
  assert.ok(diagnosticEvents.every(event => event.providerActivity === "not_observable"));
  for (const id of new Set(diagnosticEvents.map(event => event.attemptId))) {
    const trace = readOpenClawTransportDiagnostic(id)!;
    assert.equal(trace[0].phase, "attempt_started");
    assert.equal(trace.filter(event => !["attempt_started", "http_headers_received"].includes(event.phase)).length, 1);
  }
  assert.doesNotMatch(JSON.stringify(diagnosticEvents),
    /unit-test-only-gateway-token|mock response|Sensitive upstream detail|Controlled response|PRIVATE_BODY/);
  console.log("PASS: actual app adapter emits isolated sanitized phases, retaining existing responses and timeout behavior");
} finally {
  logger.info = originalInfo;
  globalThis.fetch = originalFetch;
  if (originalAbortSignalTimeout) {
    Object.defineProperty(AbortSignal, "timeout", originalAbortSignalTimeout);
  } else {
    Reflect.deleteProperty(AbortSignal, "timeout");
  }
  if (originalLocalMode === undefined) delete process.env.OPENCLAW_GATEWAY_LOCAL_MODE;
  else process.env.OPENCLAW_GATEWAY_LOCAL_MODE = originalLocalMode;
  if (originalGatewayUrl === undefined) delete process.env.OPENCLAW_GATEWAY_URL;
  else process.env.OPENCLAW_GATEWAY_URL = originalGatewayUrl;
  if (originalGatewayToken === undefined) delete process.env.OPENCLAW_GATEWAY_TOKEN;
  else process.env.OPENCLAW_GATEWAY_TOKEN = originalGatewayToken;
}
