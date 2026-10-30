import { getBusinessSearchProvider } from "../src/lib/businessSearchProviders";

async function main() {
  if (process.env.RUN_OSM_LIVE_TEST !== "1") {
    console.log("OSM controlled live search: SKIP (set RUN_OSM_LIVE_TEST=1 to run once)");
    return;
  }

  const provider = getBusinessSearchProvider("openstreetmap");
  if (!provider) throw new Error("OpenStreetMap provider unavailable");
  const result = await provider.search({
    sector: "ristorazione",
    niche: "ristoranti",
    location: "Madrid, Spain",
    areaShape: "radius",
    radiusMeters: 500,
    maxResults: 2,
    language: "es",
  }, AbortSignal.timeout(30_000));

  console.log(JSON.stringify({
    status: "PASS",
    provider: result.provider,
    resultCount: result.results.length,
    locationPrecision: result.locationPrecision,
    attribution: "© OpenStreetMap contributors",
    crmWrites: 0,
  }));
}

void main().catch((error) => {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : "OSM_LIVE_CHECK_FAILED";
  console.error(JSON.stringify({ status: "FAIL", code }));
  process.exitCode = 1;
});
