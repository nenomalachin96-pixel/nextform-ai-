import assert from "node:assert/strict";
import { createOpenStreetMapProvider } from "../src/lib/businessSearchProviders";

async function main() {
  const hits: string[] = [];
  const provider = createOpenStreetMapProvider({
    providerIntervalsMs: { nominatim: 0, overpass: 0 },
    retryDelaysMs: [0],
    overpassEndpoints: ["https://a.test/api/interpreter", "https://b.test/api/interpreter", "https://c.test/api/interpreter"],
    fetcher: async (input) => {
      const url = String(input);
      hits.push(new URL(url).host);
      if (url.includes("nominatim")) {
        return new Response(JSON.stringify([{ lat: "28.1", lon: "-15.4", display_name: "Las Palmas", type: "city" }]), { status: 200 });
      }
      if (url.includes("a.test")) return new Response("at capacity", { status: 502 });
      if (url.includes("b.test")) return new Response("<html>busy</html>", { status: 200 });
      return new Response(JSON.stringify({ elements: [{ type: "node", id: 7, lat: 28.1, lon: -15.4, tags: { name: "Clinica Uno", amenity: "clinic" } }] }), { status: 200 });
    },
  });
  const result = await provider.search({
    sector: "servizi", niche: "clinic", location: "Las Palmas", areaShape: "square", radiusMeters: 1000, maxResults: 20, language: "it",
  }, new AbortController().signal);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0]!.businessName, "Clinica Uno");
  assert.deepEqual(hits, ["nominatim.openstreetmap.org", "a.test", "a.test", "b.test", "c.test"], "fails over 502 (after one retry) and HTML to the next instance");
  console.log("Overpass failover: PASS");
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
