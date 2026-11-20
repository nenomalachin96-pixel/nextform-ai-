import assert from "node:assert/strict";
import type { Page, Locator } from "playwright-core";
const visible = (locator: Locator) => locator.waitFor({ state: "visible", timeout: 15_000 });
const gotoAppPage = (page: Page, url: string) => page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });

export async function exerciseOutlookSyncFeedback(page: Page, webOrigin: string, mark: (step: string) => void) {
  let syncCalls = 0;
  let failNextSync = false;
  let releaseHub: (() => void) | undefined;
  let releaseRuns: (() => void) | undefined;
  let holdRuns = false;
  let holdHub = true;
  let provider = {
    id: "email", status: "connected", authMethod: "oauth", scopes: ["Mail.Read"],
    grantedScopes: ["Mail.Read"], lastSync: new Date().toISOString(),
    lastError: "INTEGRATION_TOKEN_EXPIRED", lastErrorAt: new Date(Date.now() - 60_000).toISOString(),
    revocable: true, requiredSecrets: [], callbackUri: null, features: [], limitations: [],
    accountName: "Synthetic", automaticSyncEnabled: false,
    retryAfterAt: null as string | null, manualSyncAvailableAt: null as string | null,
  };
  const hub = (url: URL) => url.pathname === "/api/integration-hub";
  const runs = (url: URL) => url.pathname === "/api/integration-automations";
  const sync = (url: URL) => url.pathname === "/api/integration-hub/email/sync";
  await page.route(hub, async route => {
    if (holdHub) await new Promise<void>(resolve => { releaseHub = resolve; });
    await route.fulfill({ json: { providers: [provider] } });
  });
  await page.route(runs, async route => {
    if (holdRuns) await new Promise<void>(resolve => { releaseRuns = resolve; });
    await route.fulfill({ json: { runs: [], rules: [] } });
  });
  await page.route(sync, async route => {
    syncCalls++;
    if (failNextSync) {
      holdHub = true;
      provider = { ...provider, status: "error", lastError: "OUTLOOK_REFRESH_UNAVAILABLE", retryAfterAt: new Date(Date.now() + 30_000).toISOString() };
      await route.fulfill({ status: 503, json: { error: "OUTLOOK_REFRESH_UNAVAILABLE" } });
      return;
    }
    holdRuns = true;
    provider = { ...provider, manualSyncAvailableAt: new Date(Date.now() + 60_000).toISOString() };
    await route.fulfill({ json: {
      scanned: 2, previewsCreated: 0, candidatesCreated: 0, duplicates: 2, excluded: 0,
      pendingCandidates: 0, pagesProcessed: 1, hasMore: false, cursorRecovery: "none",
      syncedAt: new Date().toISOString(),
    } });
  });
  try {
    mark("Outlook loading never invites connection");
    await gotoAppPage(page, webOrigin + "/lead-inbox");
    await visible(page.getByTestId("outlook-inbox-review"));
    assert.match(await page.getByTestId("outlook-inbox-review").innerText(), /Verifica della connessione/);
    assert.equal(await page.getByText("Collega Outlook per leggere", { exact: false }).count(), 0);
    holdHub = false; releaseHub?.();
    await visible(page.getByTestId("button-sync-outlook-inbox"));
    assert.equal(await page.getByTestId("outlook-last-error").count(), 0, "Recovered error has no reconnection instruction");
    assert.match(await page.getByTestId("outlook-inbox-review").innerText(), /automatica disattivata sul server/);
    await page.getByTestId("button-sync-outlook-inbox").click();
    await visible(page.getByTestId("text-outlook-sync-result"));
    await visible(page.getByTestId("outlook-refreshing"));
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").innerText(), "Sincronizza email", "Confirmed reading ends before slow list refresh");
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").isDisabled(), true);
    assert.equal(syncCalls, 1);
    holdRuns = false; releaseRuns?.();
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/settings" && response.request().method() === "PUT" && response.ok());
    await page.locator("aside").getByTestId("button-lang-es").click();
    await saved;
    await visible(page.getByText("Solicitudes de correo de Outlook"));
    assert.match(await page.getByTestId("outlook-cooldown").innerText(), /Próxima lectura disponible/);
    provider = { ...provider, status: "error", lastError: "OUTLOOK_REFRESH_UNAVAILABLE", retryAfterAt: new Date(Date.now() + 120_000).toISOString() };
    await gotoAppPage(page, webOrigin + "/connections");
    await gotoAppPage(page, webOrigin + "/lead-inbox");
    await visible(page.getByTestId("outlook-last-error"));
    assert.match(await page.getByTestId("outlook-last-error").innerText(), /temporalmente/);
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").isDisabled(), true, "Server backoff survives navigation");
    assert.equal(syncCalls, 1, "No automatic or duplicate sync request");
    provider = { ...provider, status: "connected", retryAfterAt: null, manualSyncAvailableAt: null };
    holdHub = true;
    await gotoAppPage(page, webOrigin + "/lead-inbox");
    await visible(page.getByTestId("outlook-inbox-review"));
    assert.match(await page.getByTestId("outlook-inbox-review").innerText(), /Comprobando la conexión/);
    holdHub = false; releaseHub?.();
    await visible(page.getByTestId("button-sync-outlook-inbox"));
    failNextSync = true;
    await page.getByTestId("button-sync-outlook-inbox").click();
    await visible(page.getByTestId("text-outlook-sync-error"));
    assert.match(await page.getByTestId("text-outlook-sync-error").innerText(), /temporalmente/);
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").innerText(), "Sincronizar correo");
    assert.equal(await page.getByTestId("button-sync-outlook-inbox").isDisabled(), true, "Slow state refresh after an error prevents duplicate requests");
    holdHub = false; releaseHub?.();
    assert.equal(syncCalls, 2);
    console.log("PASS: Outlook loading IT/ES, recovered error, manual mode, slow success/error refresh, cooldown and persistent backoff; no duplicate requests.");
  } finally {
    holdHub = false; holdRuns = false; releaseHub?.(); releaseRuns?.();
    await page.unroute(hub); await page.unroute(runs); await page.unroute(sync);
  }
}
