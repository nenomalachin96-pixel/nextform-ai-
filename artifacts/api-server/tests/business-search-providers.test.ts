import assert from "node:assert/strict";
import {
  BusinessProviderError,
  buildOverpassQuery,
  createOpenStreetMapProvider,
  getBusinessSearchProvider,
  getBusinessProviderHealth,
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

  let timeoutCalls = 0;
  const timeoutProvider = createOpenStreetMapProvider({
    timeoutMs: { nominatim: 10, overpass: 10 },
    retryDelaysMs: [0],
    providerIntervalsMs: { nominatim: 0, overpass: 0 },
    fetcher: async (_input, init) => {
      timeoutCalls++;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("fixture timeout")), { once: true });
      });
    },
  });
  await assert.rejects(
    timeoutProvider.checkAvailability({
      location: "Madrid", language: "es",
    }, new AbortController().signal),
    (error: unknown) => error instanceof BusinessProviderError && error.code === "OSM_PROVIDER_TIMEOUT",
  );
  assert.equal(timeoutCalls, 2, "timeout retries are bounded to one retry");
  assert.equal(getBusinessProviderHealth().errorCode, "OSM_PROVIDER_TIMEOUT");

  let serverErrorCalls = 0;
  const exhaustedProvider = createOpenStreetMapProvider({
    retryDelaysMs: [0],
    providerIntervalsMs: { nominatim: 0, overpass: 0 },
    fetcher: async () => {
      serverErrorCalls++;
      return new Response("unavailable", { status: 503 });
    },
  });
  await assert.rejects(
    exhaustedProvider.checkAvailability({
      location: "Madrid", language: "es",
    }, new AbortController().signal),
    (error: unknown) => error instanceof BusinessProviderError && error.code === "OSM_PROVIDER_UNAVAILABLE",
  );
  assert.equal(serverErrorCalls, 2, "provider errors stop after the bounded retry");

  let emptySearchCalls = 0;
  const emptyProvider = createOpenStreetMapProvider({
    providerIntervalsMs: { nominatim: 0, overpass: 0 },
    retryDelaysMs: [0],
    fetcher: async (input) => {
      emptySearchCalls++;
      return String(input).includes("nominatim.openstreetmap.org")
        ? new Response(JSON.stringify([{
          lat: "40.4168", lon: "-3.7038", display_name: "Madrid, Spain", type: "city", addresstype: "city",
        }]), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ elements: [] }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  await emptyProvider.checkAvailability({ location: "Madrid", language: "es" }, new AbortController().signal);
  const emptyResult = await emptyProvider.search({
    sector: "food", niche: "restaurant", location: "Madrid",
    areaShape: "radius", radiusMeters: 500, maxResults: 5, language: "es",
  }, new AbortController().signal);
  assert.equal(emptyResult.results.length, 0, "an empty provider response remains an empty result, not a provider error");
  assert.equal(emptySearchCalls, 2, "availability check geocoding is reused by the scan");
  assert.equal(getBusinessProviderHealth().availability, "available");
  assert.equal(getBusinessSearchProvider("google_places"), null, "unconfigured future providers make no requests");

  console.log("Business search provider fixtures: PASS (timeouts, bounded retries, no results, provider status, and URL-provider fallback remain separate)");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
