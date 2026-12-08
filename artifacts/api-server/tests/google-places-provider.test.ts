import assert from "node:assert/strict";
import {
  BusinessProviderError,
  createGooglePlacesProvider,
  getBusinessSearchProvider,
} from "../src/lib/businessSearchProviders";

async function main() {
  delete process.env.GOOGLE_PLACES_API_KEY;
  assert.equal(getBusinessSearchProvider("google_places"), null, "unconfigured Google Places makes no requests");
  process.env.GOOGLE_PLACES_API_KEY = "test-key";
  assert.equal(getBusinessSearchProvider("google_places")?.id, "google_places", "Google Places turns on with its API key");
  delete process.env.GOOGLE_PLACES_API_KEY;

  const placesRequests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  const placesProvider = createGooglePlacesProvider("secret-key", {
    fetcher: async (input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      placesRequests.push({ url: String(input), headers: new Headers(init?.headers), body });
      const page = body.pageToken ? 2 : 1;
      const places = page === 1
        ? [
          { id: "ChIJabc123", displayName: { text: "Clinica Dental Sol" }, formattedAddress: "Calle Mayor 1, Madrid", shortFormattedAddress: "Calle Mayor 1",
            location: { latitude: 40.41, longitude: -3.7 }, primaryTypeDisplayName: { text: "Dentista" }, googleMapsUri: "https://maps.google.com/?cid=1",
            websiteUri: "https://clinicasol.es", internationalPhoneNumber: "+34 600 000 000", rating: 4.62, userRatingCount: 87 },
          { id: "ChIJclosed", displayName: { text: "Cerrada" }, location: { latitude: 40.4, longitude: -3.7 }, businessStatus: "CLOSED_PERMANENTLY" },
          { id: "ChIJabc123", displayName: { text: "Duplicate" }, location: { latitude: 40.4, longitude: -3.7 } },
          { id: "bad id!", displayName: { text: "Bad" }, location: { latitude: 40.4, longitude: -3.7 } },
        ]
        : [{ id: "ChIJdef456", displayName: { text: "Dentistas Norte" }, location: { latitude: 40.5, longitude: -3.6 } }];
      return new Response(JSON.stringify(page === 1 ? { places, nextPageToken: "tok" } : { places }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  await placesProvider.checkAvailability({ location: "Madrid", language: "es" }, new AbortController().signal);
  assert.equal(placesRequests.length, 0, "Google availability check makes no billed request");
  const placesResult = await placesProvider.search({
    sector: "salud", niche: "dentista", location: "Madrid",
    areaShape: "radius", radiusMeters: 1000, maxResults: 25, language: "es",
  }, new AbortController().signal);
  assert.equal(placesRequests.length, 2, "follows one next page token");
  assert.equal(placesRequests[0]!.url, "https://places.googleapis.com/v1/places:searchText");
  assert.equal(placesRequests[0]!.headers.get("x-goog-api-key"), "secret-key");
  assert.ok(placesRequests[0]!.headers.get("x-goog-fieldmask")?.includes("places.websiteUri"));
  assert.equal(placesRequests[0]!.body.textQuery, "Clínicas dentales en Madrid");
  assert.equal(placesRequests[0]!.body.languageCode, "es");
  assert.equal(placesRequests[1]!.body.pageToken, "tok");
  assert.equal(placesResult.provider, "google_places");
  assert.deepEqual(placesResult.results.map((item) => item.externalId), ["ChIJabc123", "ChIJdef456"], "closed, duplicate and malformed places are dropped");
  const first = placesResult.results[0]!;
  assert.equal(first.sourceProvider, "google_places");
  assert.equal(first.website, "https://clinicasol.es/");
  assert.equal(first.phone, "+34 600 000 000");
  assert.equal(first.rating, "4.6");
  assert.equal(first.reviewCount, 87);
  assert.equal(first.location, "Calle Mayor 1");
  assert.equal(first.leadScore, 90);
  assert.equal(placesResult.results[1]!.sourceUrl, "https://www.google.com/maps/place/?q=place_id:ChIJdef456");

  for (const [status, body, code] of [
    [403, "{}", "PLACES_AUTH_FAILED"],
    [400, '{"error":{"message":"API key not valid"}}', "PLACES_KEY_INVALID"],
    [403, '{"error":{"details":[{"reason":"BILLING_DISABLED"}]}}', "PLACES_BILLING_REQUIRED"],
    [429, "{}", "PLACES_RATE_LIMIT"],
    [500, "{}", "PLACES_PROVIDER_UNAVAILABLE"],
    [200, "not json", "PLACES_RESPONSE_INVALID"],
  ] as const) {
    const failing = createGooglePlacesProvider("k", { fetcher: async () => new Response(body, { status }) });
    await assert.rejects(
      failing.search({ sector: "x", niche: "fontanero", location: "Bilbao", areaShape: "radius", radiusMeters: 1000, maxResults: 5, language: "es" }, new AbortController().signal),
      (error: unknown) => error instanceof BusinessProviderError && error.code === code,
      `HTTP ${status} maps to ${code}`,
    );
  }

  console.log("Google Places provider: PASS (env gating, request shape, pagination, mapping, error codes)");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
