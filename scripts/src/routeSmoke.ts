import assert from "node:assert/strict";
import type { BrowserContext, Page } from "playwright-core";

export async function blockRemoteFonts(context: BrowserContext) {
  // Functional tests use system fallbacks; no third-party font availability
  // should decide whether a local authenticated route can be exercised.
  await context.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
}

export async function runRouteSmoke(page: Page, origin: string, mark: (step: string) => void) {
  const routes = ["/dashboard", "/prompts", "/agents", "/opportunities", "/activities", "/clients",
    "/projects", "/documents", "/drafts", "/connections", "/lead-inbox", "/acquisition-strategy",
    "/business-scraper", "/api-webhooks", "/social", "/settings"];
  const durations: number[] = [];
  for (const viewport of [
    { name: "desktop", width: 1440, height: 900 },
    { name: "mobile", width: 390, height: 760 },
  ]) {
    await page.setViewportSize(viewport);
    for (const route of routes) {
      mark(`${viewport.name} route ${route}`);
      const started = Date.now();
      await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("global-quick-create").waitFor({ state: "visible" });
      await page.getByTestId("state-route-loading").waitFor({ state: "detached", timeout: 15_000 });
      assert.equal(new URL(page.url()).pathname, route);
      durations.push(Date.now() - started);
      if (viewport.name === "mobile") {
        const size = await page.locator("html").evaluate(element => ({
          viewport: element.ownerDocument.documentElement.clientWidth,
          content: element.ownerDocument.documentElement.scrollWidth,
        }));
        assert.ok(size.content <= size.viewport + 1, `${route} does not overflow the mobile viewport`);
      }
    }
  }
  console.log(`PASS: ${routes.length} authenticated routes fully rendered on desktop/mobile; max route navigation ${Math.max(...durations)} ms`);
  await page.setViewportSize({ width: 1440, height: 720 });
}
