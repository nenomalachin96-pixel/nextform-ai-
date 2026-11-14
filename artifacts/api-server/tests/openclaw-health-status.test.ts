import assert from "node:assert/strict";
import { checkOpenClawHealth } from "../src/lib/openclawProvider";

// No inherited credential is used; fetch is replaced before any check.
process.env.OPENCLAW_GATEWAY_LOCAL_MODE = "1";
process.env.OPENCLAW_GATEWAY_URL = "http://127.0.0.1:18789";
process.env.OPENCLAW_GATEWAY_TOKEN = "fictitious-health-token";
const originalFetch = globalThis.fetch;
try {
  for (const scenario of ["ok", "denied", "malformed", "catalog_error", "offline", "health_error", "health_denied"]) {
    const paths: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "http://127.0.0.1:18789");
      assert.equal(init?.method, "GET");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fictitious-health-token");
      assert.equal(init?.body, undefined);
      paths.push(url.pathname);
      if (scenario === "offline") throw new Error("unsafe contents must not escape");
      if (url.pathname === "/health") return new Response('{"status":"live"}', {
        status: scenario === "health_denied" ? 403 : scenario === "health_error" ? 503 : 200,
      });
      assert.equal(url.pathname, "/v1/models");
      if (scenario === "denied") return new Response("secret upstream contents", { status: 401 });
      if (scenario === "catalog_error") throw new Error("unsafe token or CRM contents");
      return new Response(JSON.stringify(scenario === "malformed" ? { unexpected: "private content" }
        : { data: [{ id: "openclaw/default" }, { id: "untrusted-private-alias" }] }));
    };
    const state = await checkOpenClawHealth();
    assert.equal(state.modelAvailability, "not_verified");
    assert.equal(state.authentication, scenario === "ok" ? "verified" : ["denied", "health_denied"].includes(scenario) ? "rejected" : "not_verified");
    assert.equal(state.advertisedAlias, scenario === "ok" ? "openclaw/default" : null);
    assert.equal(state.status, ["offline", "health_error", "health_denied"].includes(scenario) ? "unreachable" : "reachable");
    assert.deepEqual(paths, ["offline", "health_error", "health_denied"].includes(scenario) ? ["/health"] : ["/health", "/v1/models"]);
    assert.doesNotMatch(JSON.stringify(state), /fictitious|private content|upstream contents|untrusted-private/);
  }
  delete process.env.OPENCLAW_GATEWAY_TOKEN;
  globalThis.fetch = async () => { throw new Error("must not request without configuration"); };
  const missing = await checkOpenClawHealth();
  assert.equal(missing.status, "not_configured");
  assert.equal(missing.authentication, "not_verified");
  console.log("PASS: health/auth/catalog remain separate; unavailable, rejected, malformed and missing config; GET-only mocks, no content leaks");
} finally {
  globalThis.fetch = originalFetch;
}
