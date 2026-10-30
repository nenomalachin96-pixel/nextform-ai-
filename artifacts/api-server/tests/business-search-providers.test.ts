import assert from "node:assert/strict";
import {
  BusinessProviderError,
  buildOverpassQuery,
  getBusinessSearchProvider,
  mapBusinessCategory,
  parseOverpassBusinesses,
} from "../src/lib/businessSearchProviders";

async function main() {
  assert.equal(mapBusinessCategory("food", "Restaurantes")?.id, "restaurant");
  assert.equal(mapBusinessCategory("professional services", "unknown niche"), null);
  const circleQuery = buildOverpassQuery({
    latitude: 41.3874,
    longitude: 2.1686,
    areaShape: "radius",
    radiusMeters: 500,
    tags: [{ key: "amenity", value: "restaurant" }],
  });
  assert.match(circleQuery, /\[timeout:15\]/);
  assert.match(circleQuery, /\[maxsize:2097152\]/);
  assert.match(circleQuery, /around:500,41\.38740,2\.16860/);
  const squareQuery = buildOverpassQuery({
    latitude: 41.3874,
    longitude: 2.1686,
    areaShape: "square",
    radiusMeters: 1_000,
    tags: [{ key: "shop", value: "supermarket" }],
  });
  assert.match(squareQuery, /nwr\["shop"="supermarket"\]\(\d/);

  const fixture = parseOverpassBusinesses([
    {
      type: "node", id: 42, lat: 41.38, lon: 2.16,
      tags: {
        name: "Example Restaurant", amenity: "restaurant",
        website: "https://example.test", phone: "+34123456789",
        email: "hello@example.test", "addr:city": "Barcelona",
      },
    },
    {
      type: "node", id: 42, lat: 41.38, lon: 2.16,
      tags: { name: "Duplicate", amenity: "restaurant" },
    },
    { type: "node", id: 43, lat: 41.38, lon: 2.16, tags: { amenity: "restaurant" } },
    { type: "invalid", id: 44, lat: 41.38, lon: 2.16, tags: { name: "Invalid" } },
  ], "Barcelona", "city", 10);
  assert.equal(fixture.length, 1);
  assert.equal(fixture[0]?.sourceUrl, "https://www.openstreetmap.org/node/42");
  assert.equal(fixture[0]?.email, "hello@example.test");
  assert.ok(fixture[0]?.leadScore);
  assert.ok(fixture[0]?.scoreReasons.includes("public_website"));

  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const requestTimes: number[] = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      requestTimes.push(Date.now());
      if (url.includes("nominatim.openstreetmap.org")) {
        return new Response(JSON.stringify([{
          lat: "41.3874", lon: "2.1686", display_name: "Barcelona, Spain",
          type: "city", addresstype: "city",
        }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ elements: [{
        type: "node", id: 901, lat: 41.387, lon: 2.169,
        tags: { name: "Fixture Business", amenity: "restaurant" },
      }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const provider = getBusinessSearchProvider("openstreetmap");
    assert.ok(provider);
    const result = await provider.search({
      sector: "food",
      niche: "restaurant",
      location: "Barcelona",
      areaShape: "radius",
      radiusMeters: 500,
      maxResults: 2,
      language: "es",
    }, new AbortController().signal);
    assert.equal(result.results.length, 1);
    assert.equal(result.resolvedLocation, "Barcelona, Spain");
    assert.equal(result.coverageNote, "OSM_COVERAGE_VARIABLE");
    assert.equal(calls.length, 2);
    assert.equal(new Headers(calls[0]?.init?.headers).get("user-agent"), "NEXTFORM AI Business Search/1.0");
    assert.equal(calls[1]?.init?.method, "POST");
    assert.match(String(calls[1]?.init?.body), /amenity/);

    globalThis.fetch = (async () => new Response("rate limited", { status: 429 })) as typeof fetch;
    const retryStartedAt = Date.now();
    await assert.rejects(
      provider.search({
        sector: "food", niche: "restaurant", location: "Barcelona",
        areaShape: "radius", radiusMeters: 500, maxResults: 2, language: "it",
      }, new AbortController().signal),
      (error: unknown) => error instanceof BusinessProviderError && error.code === "OSM_RATE_LIMIT",
    );
    assert.ok(Date.now() - retryStartedAt >= 1_000, "Nominatim requests are spaced by at least one second");
  } finally {
    globalThis.fetch = originalFetch;
  }

  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(
    getBusinessSearchProvider("openstreetmap")!.search({
      sector: "food", niche: "restaurant", location: "Barcelona",
      areaShape: "radius", radiusMeters: 500, maxResults: 2, language: "it",
    }, stopped.signal),
    (error: unknown) => error instanceof BusinessProviderError && error.code === "OSM_SEARCH_STOPPED",
  );
  console.log("Business search provider fixtures: PASS");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
