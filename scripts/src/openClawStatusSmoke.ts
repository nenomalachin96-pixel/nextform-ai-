import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type { Page } from "playwright-core";

// Backend transport fixture only. Every fetch is intercepted before DNS/socket
// access; no native-fetch fallback, model call or user Gateway is possible.
export function openClawStatusPreloaderSource() {
  return `
    import { readFileSync, appendFileSync } from "node:fs";
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = init?.method || "GET";
      const trace = value => appendFileSync(process.env.NEXTFORM_OPENCLAW_MOCK_TRACE, value + "\\n");
      if (url.origin !== "https://gateway.example.test" || method !== "GET"
        || !["/health", "/v1/models"].includes(url.pathname)) {
        trace("BLOCKED_UNEXPECTED_FETCH"); throw new Error("ISOLATED_NETWORK_BLOCKED");
      }
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") !== "Bearer " + process.env.OPENCLAW_GATEWAY_TOKEN) {
        trace("INCORRECT_FIXTURE_AUTH"); return new Response("", { status: 401 });
      }
      const scenario = readFileSync(process.env.NEXTFORM_OPENCLAW_STATUS_CASE, "utf8").trim();
      trace(scenario + " GET " + url.pathname);
      if (scenario === "unreachable") throw new TypeError("fixture transport unavailable");
      if (scenario === "timeout") throw Object.assign(new Error("fixture deadline"), { name: "TimeoutError" });
      if (url.pathname === "/health") return new Response('{"status":"live"}', { status: 200 });
      if (scenario === "rejected") return new Response("", { status: 401 });
      return new Response('{"data":[{"id":"openclaw/default"}]}', { status: 200 });
    };
  `;
}

export async function runOpenClawStatusSmoke(
  page: Page, origin: string, tracePath: string, casePath: string,
  mark: (step: string) => void,
) {
  const panel = page.getByTestId("panel-openclaw-connection");
  const levels = page.getByTestId("openclaw-verification-levels");
  async function expanded() {
    await panel.waitFor({ state: "visible" });
    if (!(await panel.evaluate(element => (element as { open?: boolean }).open))) {
      await panel.locator("summary").click();
    }
    await levels.waitFor({ state: "visible" });
  }
  async function verify(language: "it" | "es", scenario: string) {
    await expanded();
    const expectedAuth = scenario === "ok" ? (language === "it" ? "Verificata" : "Verificada")
      : scenario === "rejected" ? (language === "it" ? "Rifiutata" : "Rechazada")
        : language === "it" ? "Non verificata" : "No verificada";
    await page.waitForFunction(({ auth, model }) => {
      const entries = (globalThis as unknown as {
        document: { querySelectorAll: (selector: string) => ArrayLike<{ textContent: string | null }> };
      }).document.querySelectorAll('[data-testid="openclaw-verification-levels"] dd');
      return entries[0]?.textContent === auth && entries[2]?.textContent === model;
    }, { auth: expectedAuth, model: language === "it"
      ? "Non verificata: salute e catalogo non provano una risposta del modello."
      : "No verificada: la salud y el catálogo no demuestran una respuesta del modelo." });
    assert.equal(await levels.locator("dd").nth(1).innerText(), scenario === "ok" ? "openclaw/default"
      : language === "it" ? "Non verificato" : "No verificado");
    const status = await page.getByTestId("status-openclaw").innerText();
    assert.ok(status.includes(["ok", "rejected"].includes(scenario)
      ? language === "it" ? "Gateway raggiungibile" : "Gateway accesible"
      : language === "it" ? "Gateway non configurato/raggiungibile" : "Gateway no configurado/accesible"));
    const text = await panel.innerText();
    assert.doesNotMatch(text, /modello operativo|modelo operativo|modelo verificado|modello verificato/i);
    if (scenario !== "ok") {
      assert.equal(await page.getByTestId("text-openclaw-error").innerText(),
        scenario === "rejected" ? "OPENCLAW_AUTH_FAILED"
          : scenario === "timeout" ? "OPENCLAW_TIMEOUT" : "OPENCLAW_UNREACHABLE");
    }
  }
  for (const language of ["it", "es"] as const) {
    await page.goto(`${origin}/connections`);
    const languageButton = page.locator("aside").getByTestId(`button-lang-${language}`);
    if (await languageButton.getAttribute("aria-pressed") !== "true") {
      const saved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/settings"
        && response.request().method() === "PUT");
      await languageButton.click();
      assert.equal((await saved).status(), 200);
    }
    for (const scenario of ["ok", "rejected", "unreachable", "timeout"]) {
      mark(`OpenClaw authenticated browser ${language}: ${scenario}`);
      await writeFile(casePath, scenario);
      const health = page.waitForResponse(response => new URL(response.url()).pathname === "/api/openclaw/health");
      await page.reload({ waitUntil: "domcontentloaded" });
      const result = await health;
      assert.equal(result.status(), 200, "protected real status handler ran, not login/anonymous rejection");
      const state = await result.json();
      assert.equal(state.modelAvailability, "not_verified");
      await verify(language, scenario);
      assert.equal(await languageButton.getAttribute("aria-pressed"), "true", "language persists after reload");
      // Exercise client-side navigation as well as a full reload.
      await page.locator("aside").getByTestId("link-nav-dashboard").click();
      await page.waitForURL("**/dashboard");
      await page.locator("aside").getByTestId("link-nav-connections").click();
      await page.waitForURL("**/connections");
      await verify(language, scenario);
      console.log(`PASS: authenticated browser ${language} ${scenario}, reload and navigation; model remains unverified`);
    }
  }
  const trace = (await readFile(tracePath, "utf8")).trim().split("\n").filter(Boolean);
  assert.ok(trace.length > 0);
  assert.ok(trace.every(line => /^(ok|rejected|unreachable|timeout) GET \/(health|v1\/models)$/.test(line)));
  assert.ok(trace.some(line => line === "ok GET /v1/models"));
  assert.ok(trace.some(line => line === "rejected GET /v1/models"));
  assert.ok(!trace.some(line => /POST|completions|BLOCKED|INCORRECT/.test(line)));
  console.log("PASS: backend mock observed only authenticated health/catalog GET; zero completions or external fetch fallback");
}
