export type SearchLanguage = "it" | "es";
export type SearchAreaShape = "radius" | "square";

export type BusinessSearchInput = {
  sector: string;
  niche: string;
  location: string;
  areaShape: SearchAreaShape;
  radiusMeters: number;
  maxResults: number;
  language: SearchLanguage;
  reserveProviderSlot?: (provider: "nominatim" | "overpass", signal: AbortSignal) => Promise<void>;
};

export type SearchProviderId = "openstreetmap" | "google_places";

export type DiscoveredBusiness = {
  businessName: string;
  category: string;
  location: string;
  sourceProvider: SearchProviderId;
  externalId: string;
  sourceUrl: string;
  latitude: number;
  longitude: number;
  locationPrecision: string;
  website: string | null;
  phone: string | null;
  email: string | null;
  leadScore: number;
  scoreReasons: string[];
  rating?: string | null;
  reviewCount?: number | null;
};

export type BusinessSearchResult = {
  provider: SearchProviderId;
  resolvedLocation: string;
  locationPrecision: string;
  coverageNote: string;
  results: DiscoveredBusiness[];
};

export type BusinessProviderErrorCode =
  | "OSM_UNSUPPORTED_CATEGORY"
  | "OSM_LOCATION_NOT_FOUND"
  | "OSM_RATE_LIMIT"
  | "OSM_PROVIDER_UNAVAILABLE"
  | "OSM_PROVIDER_TIMEOUT"
  | "OSM_RESPONSE_INVALID"
  | "OSM_RESPONSE_TOO_LARGE"
  | "OSM_AREA_TOO_LARGE"
  | "OSM_SEARCH_STOPPED"
  | "OSM_PROVIDER_NOT_CONFIGURED"
  | "PLACES_NOT_CONFIGURED"
  | "PLACES_AUTH_FAILED"
  | "PLACES_KEY_INVALID"
  | "PLACES_KEY_RESTRICTED"
  | "PLACES_BILLING_REQUIRED"
  | "PLACES_API_DISABLED"
  | "PLACES_RATE_LIMIT"
  | "PLACES_PROVIDER_UNAVAILABLE"
  | "PLACES_PROVIDER_TIMEOUT"
  | "PLACES_RESPONSE_INVALID"
  | "PLACES_SEARCH_STOPPED";

export class BusinessProviderError extends Error {
  constructor(readonly code: BusinessProviderErrorCode) {
    super(code);
    this.name = "BusinessProviderError";
  }
}

export interface BusinessSearchProvider {
  readonly id: SearchProviderId;
  checkAvailability(input: Pick<BusinessSearchInput, "location" | "language" | "reserveProviderSlot">, signal: AbortSignal): Promise<void>;
  search(input: BusinessSearchInput, signal: AbortSignal): Promise<BusinessSearchResult>;
}

type TagFilter = { key: string; value: string };
type CategoryMapping = { id: string; labels: { it: string; es: string }; aliases: string[]; tags: TagFilter[] };

const categories: CategoryMapping[] = [
  { id: "restaurant", labels: { it: "Ristoranti", es: "Restaurantes" }, aliases: ["ristorante", "ristoranti", "restaurante", "restaurantes", "restaurant", "restaurants"], tags: [{ key: "amenity", value: "restaurant" }] },
  { id: "cafe", labels: { it: "Caffè e bar", es: "Cafeterías y bares" }, aliases: ["caffe", "caffè", "bar", "cafe", "café", "cafeteria", "cafetería", "cafeterias", "cafeterías"], tags: [{ key: "amenity", value: "cafe" }, { key: "amenity", value: "bar" }] },
  { id: "hotel", labels: { it: "Hotel", es: "Hoteles" }, aliases: ["hotel", "hotels", "hoteles", "albergo", "alberghi"], tags: [{ key: "tourism", value: "hotel" }] },
  { id: "dentist", labels: { it: "Studi dentistici", es: "Clínicas dentales" }, aliases: ["dentista", "dentisti", "dental", "dentist", "dentists", "clinica dental", "clínica dental"], tags: [{ key: "amenity", value: "dentist" }, { key: "healthcare", value: "dentist" }] },
  { id: "lawyer", labels: { it: "Studi legali", es: "Despachos de abogados" }, aliases: ["avvocato", "avvocati", "studio legale", "abogado", "abogados", "lawyer", "lawyers"], tags: [{ key: "office", value: "lawyer" }] },
  { id: "accountant", labels: { it: "Studi contabili", es: "Asesorías contables" }, aliases: ["commercialista", "commercialisti", "contabile", "asesoria", "asesoría", "contabilidad", "accountant", "accountants"], tags: [{ key: "office", value: "accountant" }] },
  { id: "marketing", labels: { it: "Agenzie marketing", es: "Agencias de marketing" }, aliases: ["marketing", "agenzia marketing", "agenzie marketing", "agencia marketing", "agencias de marketing", "advertising agency", "agenzia pubblicitaria"], tags: [{ key: "office", value: "advertising_agency" }] },
  { id: "beauty", labels: { it: "Centri estetici e parrucchieri", es: "Centros de belleza y peluquerías" }, aliases: ["estetica", "estetista", "centro estetico", "belleza", "centro de belleza", "peluqueria", "peluquería", "parrucchiere", "beauty", "hairdresser"], tags: [{ key: "shop", value: "beauty" }, { key: "shop", value: "hairdresser" }] },
  { id: "fitness", labels: { it: "Palestre", es: "Gimnasios" }, aliases: ["palestra", "palestre", "gimnasio", "gimnasios", "fitness", "gym", "gyms"], tags: [{ key: "leisure", value: "fitness_centre" }] },
  { id: "clinic", labels: { it: "Cliniche", es: "Clínicas" }, aliases: ["clinica", "cliniche", "clínica", "clínicas", "clinic", "clinics"], tags: [{ key: "amenity", value: "clinic" }, { key: "healthcare", value: "clinic" }] },
  { id: "real_estate", labels: { it: "Agenzie immobiliari", es: "Agencias inmobiliarias" }, aliases: ["immobiliare", "agenzia immobiliare", "agenzie immobiliari", "inmobiliaria", "inmobiliarias", "real estate", "estate agent"], tags: [{ key: "office", value: "estate_agent" }] },
  { id: "supermarket", labels: { it: "Supermercati", es: "Supermercados" }, aliases: ["supermercato", "supermercati", "supermercado", "supermercados", "supermarket", "supermarkets"], tags: [{ key: "shop", value: "supermarket" }] },
  { id: "coworking", labels: { it: "Spazi coworking", es: "Espacios de coworking" }, aliases: ["coworking", "coworking space", "spazio coworking", "espacio coworking"], tags: [{ key: "office", value: "coworking" }] },
];

function fold(value: string) {
  return value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").trim().toLocaleLowerCase();
}

export function mapBusinessCategory(sector: string, niche: string) {
  const normalizedNiche = fold(niche);
  const search = [normalizedNiche, normalizedNiche.replace(/[_-]+/g, " "), fold(sector)].filter(Boolean);
  return categories.find((category) =>
    search.some((value) => category.id === value ||
      category.aliases.some((alias) => value === fold(alias) || value.includes(fold(alias))))
  ) ?? null;
}

export function availableOsmCategories() {
  return categories.map(({ id, labels }) => ({ id, ...labels }));
}

export function buildOverpassQuery(input: {
  latitude: number;
  longitude: number;
  areaShape: SearchAreaShape;
  radiusMeters: number;
  tags: TagFilter[];
}) {
  const { latitude, longitude, areaShape, radiusMeters, tags } = input;
  const selectors = tags.map(({ key, value }) => {
    const safeKey = key.replace(/[^a-z0-9:_-]/gi, "");
    const safeValue = value.replace(/[^a-z0-9:_-]/gi, "");
    const area = areaShape === "radius"
      ? `(around:${radiusMeters},${latitude.toFixed(5)},${longitude.toFixed(5)})`
      : (() => {
        const latDelta = radiusMeters / 2 / 111_320;
        const lonDelta = radiusMeters / 2 / (111_320 * Math.max(0.1, Math.cos(latitude * Math.PI / 180)));
        const south = (latitude - latDelta).toFixed(5);
        const west = (longitude - lonDelta).toFixed(5);
        const north = (latitude + latDelta).toFixed(5);
        const east = (longitude + lonDelta).toFixed(5);
        return `(${south},${west},${north},${east})`;
      })();
    return `nwr["${safeKey}"="${safeValue}"]${area};`;
  });
  return `[out:json][timeout:15][maxsize:2097152];(${selectors.join("")});out center tags;`;
}

type GeocodeResult = {
  lat: string;
  lon: string;
  display_name: string;
  type?: string;
  class?: string;
  addresstype?: string;
};
type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const OSM_USER_AGENT = "NEXTFORM AI Business Search/1.0";
const NOMINATIM_INTERVAL_MS = 1_100;
const OVERPASS_INTERVAL_MS = 5_000;
// The main public instance is often "at capacity" (502/504); fall back to other public instances.
export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
] as const;
const OVERPASS_FAILOVER_CODES = new Set<BusinessProviderErrorCode>([
  "OSM_PROVIDER_UNAVAILABLE", "OSM_PROVIDER_TIMEOUT", "OSM_RATE_LIMIT", "OSM_RESPONSE_INVALID",
]);
const MAX_PROVIDER_BODY_BYTES = 2_000_000;
const PROVIDER_RETRY_DELAYS_MS = [250] as const;
const queues = new Map<string, Promise<void>>();
const lastRequestAt = new Map<string, number>();
export type BusinessProviderAvailability = "unknown" | "available" | "unavailable";
export type BusinessProviderHealth = {
  availability: BusinessProviderAvailability;
  checkedAt: string | null;
  errorCode: BusinessProviderErrorCode | null;
};
let openStreetMapHealth: BusinessProviderHealth = {
  availability: "unknown",
  checkedAt: null,
  errorCode: null,
};

export function getBusinessProviderHealth(): BusinessProviderHealth {
  return { ...openStreetMapHealth };
}

export function recordBusinessProviderHealth(
  availability: BusinessProviderAvailability,
  errorCode: BusinessProviderErrorCode | null = null,
) {
  openStreetMapHealth = {
    availability,
    checkedAt: new Date().toISOString(),
    errorCode,
  };
}

export type BusinessProviderRuntime = {
  fetcher?: typeof fetch;
  timeoutMs?: { nominatim: number; overpass: number };
  retryDelaysMs?: readonly number[];
  providerIntervalsMs?: { nominatim: number; overpass: number };
  overpassEndpoints?: readonly string[];
};

async function wait(ms: number, signal: AbortSignal) {
  if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, ms);
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(new BusinessProviderError("OSM_SEARCH_STOPPED"));
    };
    function done() {
      signal.removeEventListener("abort", abort);
      resolve();
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function withProviderRateLimit<T>(
  provider: string,
  intervalMs: number,
  signal: AbortSignal,
  request: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(provider) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  queues.set(provider, previous.then(() => current));
  await previous;
  try {
    const elapsed = Date.now() - (lastRequestAt.get(provider) ?? 0);
    await wait(Math.max(0, intervalMs - elapsed), signal);
    if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
    lastRequestAt.set(provider, Date.now());
    return await request();
  } finally {
    release();
  }
}

async function getJson<T>(
  url: URL,
  provider: "nominatim" | "overpass",
  intervalMs: number,
  signal: AbortSignal,
  requestInit: { method?: "GET" | "POST"; body?: string } = {},
  runtime: BusinessProviderRuntime = {},
  reserveProviderSlot?: BusinessSearchInput["reserveProviderSlot"],
): Promise<T> {
  intervalMs = runtime.providerIntervalsMs?.[provider] ?? intervalMs;
  const timeoutMs = runtime.timeoutMs?.[provider] ?? (provider === "nominatim" ? 4_000 : 20_000);
  const retryDelays = runtime.retryDelaysMs ?? PROVIDER_RETRY_DELAYS_MS;
  const fetcher = runtime.fetcher ?? fetch;
  let lastCode: BusinessProviderErrorCode = "OSM_PROVIDER_UNAVAILABLE";

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
    await reserveProviderSlot?.(provider, signal);
    let timeoutSignal: AbortSignal | undefined;
    let response: Response;
    try {
      response = await withProviderRateLimit(provider, intervalMs, signal, () => {
        timeoutSignal = AbortSignal.timeout(timeoutMs);
        return fetcher(url, {
          method: requestInit.method ?? "GET",
          signal: AbortSignal.any([signal, timeoutSignal]),
          headers: {
            "User-Agent": OSM_USER_AGENT,
            Accept: "application/json",
            ...(requestInit.body ? { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" } : {}),
          },
          ...(requestInit.body ? { body: requestInit.body } : {}),
        });
      });
    } catch {
      if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
      lastCode = timeoutSignal?.aborted ? "OSM_PROVIDER_TIMEOUT" : "OSM_PROVIDER_UNAVAILABLE";
      recordBusinessProviderHealth("unavailable", lastCode);
      if (attempt < retryDelays.length) {
        await wait(retryDelays[attempt]!, signal);
        continue;
      }
      throw new BusinessProviderError(lastCode);
    }

    if (response.status === 429) {
      recordBusinessProviderHealth("unavailable", "OSM_RATE_LIMIT");
      throw new BusinessProviderError("OSM_RATE_LIMIT");
    }
    if (response.status >= 500 || response.status === 408) {
      lastCode = "OSM_PROVIDER_UNAVAILABLE";
      recordBusinessProviderHealth("unavailable", lastCode);
      if (attempt < retryDelays.length) {
        await wait(retryDelays[attempt]!, signal);
        continue;
      }
      throw new BusinessProviderError(lastCode);
    }
    if (!response.ok) {
      recordBusinessProviderHealth("unavailable", "OSM_PROVIDER_UNAVAILABLE");
      throw new BusinessProviderError("OSM_PROVIDER_UNAVAILABLE");
    }

    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > MAX_PROVIDER_BODY_BYTES) {
      recordBusinessProviderHealth("unavailable", "OSM_RESPONSE_TOO_LARGE");
      throw new BusinessProviderError("OSM_RESPONSE_TOO_LARGE");
    }
    try {
      const parsed = JSON.parse(body) as T;
      recordBusinessProviderHealth("available");
      return parsed;
    } catch {
      recordBusinessProviderHealth("unavailable", "OSM_RESPONSE_INVALID");
      throw new BusinessProviderError("OSM_RESPONSE_INVALID");
    }
  }
  recordBusinessProviderHealth("unavailable", lastCode);
  throw new BusinessProviderError(lastCode);
}

function precisionFor(result: GeocodeResult) {
  const type = (result.addresstype ?? result.type ?? "").toLowerCase();
  if (/suburb|neighbourhood|quarter|district/.test(type)) return "neighbourhood";
  if (/city|town|municipality/.test(type)) return "city";
  if (/village|hamlet|locality/.test(type)) return "locality";
  if (/postcode/.test(type)) return "postcode";
  return "approximate";
}

function cleanTag(value: string | undefined, max = 200) {
  if (!value) return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : null;
}

function safePublicUrl(value: string | undefined) {
  if (!value) return null;
  const raw = value.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    url.hash = "";
    return url.href.slice(0, 2048);
  } catch {
    return null;
  }
}

function safeEmail(value: string | undefined) {
  const email = cleanTag(value, 254)?.replace(/^mailto:/i, "").toLowerCase();
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function scoreBusiness(tags: Record<string, string>) {
  const reasons = ["osm_category"];
  let score = 25;
  if (tags.website || tags["contact:website"]) { score += 25; reasons.push("public_website"); }
  if (tags.phone || tags["contact:phone"]) { score += 15; reasons.push("public_phone"); }
  if (tags.email || tags["contact:email"]) { score += 15; reasons.push("public_email"); }
  if (tags["addr:city"] || tags["addr:suburb"] || tags["addr:street"]) { score += 10; reasons.push("address_data"); }
  if (tags.opening_hours) { score += 5; reasons.push("opening_hours"); }
  return { leadScore: Math.min(100, score), scoreReasons: reasons };
}

function toBusinessResult(element: OverpassElement, resolvedLocation: string, precision: string): DiscoveredBusiness | null {
  const tags = element.tags ?? {};
  const businessName = cleanTag(tags.name ?? tags["name:it"] ?? tags["name:es"], 200);
  const coordinates = element.center ?? (typeof element.lat === "number" && typeof element.lon === "number"
    ? { lat: element.lat, lon: element.lon } : null);
  if (!["node", "way", "relation"].includes(element.type) ||
      !Number.isSafeInteger(element.id) || element.id <= 0 ||
      !businessName || !coordinates || !Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lon)) return null;
  const location = cleanTag(
    tags["addr:city"] ?? tags["addr:town"] ?? tags["addr:village"] ?? tags["addr:suburb"] ?? resolvedLocation,
    200,
  ) ?? resolvedLocation;
  const website = safePublicUrl(tags["contact:website"] ?? tags.website ?? tags.url);
  const score = scoreBusiness(tags);
  const externalId = `${element.type}/${element.id}`;
  return {
    businessName,
    category: cleanTag(tags.amenity ?? tags.shop ?? tags.office ?? tags.tourism ?? tags.healthcare ?? tags.leisure, 120) ?? "business",
    location,
    sourceProvider: "openstreetmap",
    externalId,
    sourceUrl: `https://www.openstreetmap.org/${element.type}/${element.id}`,
    latitude: coordinates.lat,
    longitude: coordinates.lon,
    locationPrecision: precision,
    website,
    phone: cleanTag(tags["contact:phone"] ?? tags.phone, 80),
    email: safeEmail(tags["contact:email"] ?? tags.email ?? tags["contact:mail"]),
    ...score,
  };
}

export function parseOverpassBusinesses(
  elements: OverpassElement[],
  resolvedLocation: string,
  precision: string,
  maxResults: number,
) {
  const seen = new Set<string>();
  return elements
    .map((element) => toBusinessResult(element, resolvedLocation, precision))
    .filter((entry): entry is DiscoveredBusiness => {
      if (!entry || seen.has(entry.externalId)) return false;
      seen.add(entry.externalId);
      return true;
    })
    .slice(0, maxResults);
}

type ResolvedOsmLocation = {
  latitude: number;
  longitude: number;
  precision: string;
  resolvedLocation: string;
};

export function createOpenStreetMapProvider(runtime: BusinessProviderRuntime = {}): BusinessSearchProvider {
  const geocodeCache = new Map<string, { result: ResolvedOsmLocation; expiresAt: number }>();
  const cacheKey = (location: string, language: SearchLanguage) =>
    `${language}:${location.normalize("NFKC").trim().toLocaleLowerCase()}`;

  async function resolveLocation(
    input: Pick<BusinessSearchInput, "location" | "language" | "reserveProviderSlot">,
    signal: AbortSignal,
    forceRefresh = false,
  ): Promise<ResolvedOsmLocation> {
    const key = cacheKey(input.location, input.language);
    const cached = geocodeCache.get(key);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.result;
    const geocodeUrl = new URL("https://nominatim.openstreetmap.org/search");
    geocodeUrl.searchParams.set("q", input.location.trim().slice(0, 120));
    geocodeUrl.searchParams.set("format", "jsonv2");
    geocodeUrl.searchParams.set("limit", "1");
    geocodeUrl.searchParams.set("addressdetails", "1");
    geocodeUrl.searchParams.set("accept-language", input.language);
    const geocoded = await getJson<GeocodeResult[]>(
      geocodeUrl, "nominatim", NOMINATIM_INTERVAL_MS, signal, {}, runtime, input.reserveProviderSlot,
    );
    const place = Array.isArray(geocoded) ? geocoded[0] : undefined;
    const latitude = Number(place?.lat);
    const longitude = Number(place?.lon);
    if (!place || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new BusinessProviderError("OSM_LOCATION_NOT_FOUND");
    }
    const result = {
      latitude,
      longitude,
      precision: precisionFor(place),
      resolvedLocation: cleanTag(place.display_name, 300) ?? input.location.trim(),
    };
    geocodeCache.set(key, { result, expiresAt: Date.now() + 60_000 });
    return result;
  }

  return {
    id: "openstreetmap",
    async checkAvailability(input, signal) {
      await resolveLocation(input, signal, true);
    },
    async search(input, signal) {
      const category = mapBusinessCategory(input.sector, input.niche);
      if (!category) throw new BusinessProviderError("OSM_UNSUPPORTED_CATEGORY");
      const place = await resolveLocation(input, signal);
    const query = buildOverpassQuery({
      latitude: place.latitude,
      longitude: place.longitude,
      areaShape: input.areaShape,
      radiusMeters: input.radiusMeters,
      tags: category.tags,
      });
      let overpass: { elements?: OverpassElement[] } | null = null;
      let lastError: unknown = null;
      for (const endpoint of runtime.overpassEndpoints ?? OVERPASS_ENDPOINTS) {
        try {
          const response = await getJson<{ elements?: OverpassElement[] }>(
            new URL(endpoint),
            "overpass",
            OVERPASS_INTERVAL_MS,
            signal,
            { method: "POST", body: new URLSearchParams({ data: query }).toString() },
            runtime,
            input.reserveProviderSlot,
          );
          if (!Array.isArray(response?.elements)) throw new BusinessProviderError("OSM_RESPONSE_INVALID");
          overpass = response;
          break;
        } catch (error) {
          lastError = error;
          if (signal.aborted || !(error instanceof BusinessProviderError) || !OVERPASS_FAILOVER_CODES.has(error.code)) throw error;
        }
      }
      if (!overpass?.elements) throw lastError ?? new BusinessProviderError("OSM_PROVIDER_UNAVAILABLE");
      recordBusinessProviderHealth("available");
      const results = parseOverpassBusinesses(overpass.elements, place.resolvedLocation, place.precision, input.maxResults);
      const capped = overpass.elements.length > results.length || results.length >= input.maxResults;
      const coverageNote = capped ? "OSM_COVERAGE_CAPPED" : "OSM_COVERAGE_VARIABLE";
      return { provider: "openstreetmap", resolvedLocation: place.resolvedLocation, locationPrecision: place.precision, coverageNote, results };
    },
  };
}

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
  googleMapsUri?: string;
  websiteUri?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
};

export type GooglePlacesRuntime = {
  fetcher?: typeof fetch;
  timeoutMs?: number;
};

const GOOGLE_PLACES_ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const GOOGLE_PLACES_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.shortFormattedAddress",
  "places.location",
  "places.primaryType",
  "places.primaryTypeDisplayName",
  "places.googleMapsUri",
  "places.websiteUri",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.rating",
  "places.userRatingCount",
  "places.businessStatus",
  "nextPageToken",
].join(",");
const GOOGLE_PLACES_PAGE_SIZE = 20;

/** Maps Google's error body (never contains the key) to a specific, actionable code. */
export function googlePlacesAuthErrorCode(body: string): BusinessProviderErrorCode {
  const text = body.slice(0, 4_000);
  if (/API_KEY_INVALID|API key not valid/i.test(text)) return "PLACES_KEY_INVALID";
  if (/BILLING_DISABLED|billing/i.test(text)) return "PLACES_BILLING_REQUIRED";
  if (/SERVICE_DISABLED|ACCESS_NOT_CONFIGURED|has not been used in project|is disabled/i.test(text)) return "PLACES_API_DISABLED";
  if (/API_KEY_[A-Z_]*BLOCKED|blocked/i.test(text)) return "PLACES_KEY_RESTRICTED";
  return "PLACES_AUTH_FAILED";
}
const GOOGLE_PLACES_MAX_PAGES = 2;

function scoreGooglePlace(place: GooglePlace) {
  const reasons = ["google_places_category"];
  let score = 25;
  if (place.websiteUri) { score += 25; reasons.push("public_website"); }
  if (place.internationalPhoneNumber || place.nationalPhoneNumber) { score += 15; reasons.push("public_phone"); }
  if (place.formattedAddress) { score += 10; reasons.push("address_data"); }
  if (typeof place.userRatingCount === "number" && place.userRatingCount >= 10) { score += 10; reasons.push("review_volume"); }
  if (typeof place.rating === "number") { score += 5; reasons.push("public_rating"); }
  return { leadScore: Math.min(100, score), scoreReasons: reasons.slice(0, 6) };
}

export function parseGooglePlaces(places: GooglePlace[], fallbackLocation: string, maxResults: number) {
  const seen = new Set<string>();
  const results: DiscoveredBusiness[] = [];
  for (const place of places) {
    const externalId = cleanTag(place.id, 100);
    const businessName = cleanTag(place.displayName?.text, 200);
    const latitude = place.location?.latitude;
    const longitude = place.location?.longitude;
    if (!externalId || !/^[A-Za-z0-9_-]+$/.test(externalId) || seen.has(externalId) || !businessName) continue;
    if (typeof latitude !== "number" || typeof longitude !== "number" ||
        !Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (place.businessStatus === "CLOSED_PERMANENTLY") continue;
    seen.add(externalId);
    const mapsUrl = safePublicUrl(place.googleMapsUri);
    const rating = typeof place.rating === "number" && Number.isFinite(place.rating) ? place.rating.toFixed(1) : null;
    const reviewCount = typeof place.userRatingCount === "number" && Number.isSafeInteger(place.userRatingCount) && place.userRatingCount >= 0
      ? place.userRatingCount : null;
    results.push({
      businessName,
      category: cleanTag(place.primaryTypeDisplayName?.text ?? place.primaryType, 120) ?? "business",
      location: cleanTag(place.shortFormattedAddress ?? place.formattedAddress, 200) ?? fallbackLocation,
      sourceProvider: "google_places",
      externalId,
      sourceUrl: mapsUrl ?? `https://www.google.com/maps/place/?q=place_id:${externalId}`,
      latitude,
      longitude,
      locationPrecision: "place",
      website: safePublicUrl(place.websiteUri),
      phone: cleanTag(place.internationalPhoneNumber ?? place.nationalPhoneNumber, 80),
      email: null,
      rating,
      reviewCount,
      ...scoreGooglePlace(place),
    });
    if (results.length >= maxResults) break;
  }
  return results;
}

export function createGooglePlacesProvider(apiKey: string, runtime: GooglePlacesRuntime = {}): BusinessSearchProvider {
  const fetcher = runtime.fetcher ?? fetch;
  const timeoutMs = runtime.timeoutMs ?? 8_000;

  async function searchPage(body: Record<string, unknown>, signal: AbortSignal) {
    if (signal.aborted) throw new BusinessProviderError("PLACES_SEARCH_STOPPED");
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    let response: Response;
    try {
      response = await fetcher(GOOGLE_PLACES_ENDPOINT, {
        method: "POST",
        signal: AbortSignal.any([signal, timeoutSignal]),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK,
        },
        body: JSON.stringify(body),
      });
    } catch {
      if (signal.aborted) throw new BusinessProviderError("PLACES_SEARCH_STOPPED");
      throw new BusinessProviderError(timeoutSignal.aborted ? "PLACES_PROVIDER_TIMEOUT" : "PLACES_PROVIDER_UNAVAILABLE");
    }
    const text = await response.text();
    if (response.status === 429) throw new BusinessProviderError("PLACES_RATE_LIMIT");
    if (response.status === 401 || response.status === 403 ||
        (response.status === 400 && /API_KEY|api key/i.test(text))) {
      const code = googlePlacesAuthErrorCode(text);
      console.warn(`[google-places] HTTP ${response.status} ${code}: ${text.replace(/\s+/g, " ").slice(0, 400)}`);
      throw new BusinessProviderError(code);
    }
    if (!response.ok) throw new BusinessProviderError("PLACES_PROVIDER_UNAVAILABLE");
    if (Buffer.byteLength(text, "utf8") > MAX_PROVIDER_BODY_BYTES) throw new BusinessProviderError("PLACES_RESPONSE_INVALID");
    try {
      const parsed = JSON.parse(text) as { places?: GooglePlace[]; nextPageToken?: string };
      if (parsed.places !== undefined && !Array.isArray(parsed.places)) throw new Error("invalid");
      return parsed;
    } catch {
      throw new BusinessProviderError("PLACES_RESPONSE_INVALID");
    }
  }

  return {
    id: "google_places",
    async checkAvailability(_input, signal) {
      // No request: every Text Search call is billed, so availability is proven by the search itself.
      if (signal.aborted) throw new BusinessProviderError("PLACES_SEARCH_STOPPED");
    },
    async search(input, signal) {
      const category = mapBusinessCategory(input.sector, input.niche);
      const term = category ? category.labels[input.language] : input.niche.trim();
      const location = input.location.trim().slice(0, 120);
      const textQuery = `${term.slice(0, 120)} ${input.language === "es" ? "en" : "a"} ${location}`;
      const maxResults = Math.max(1, Math.min(input.maxResults, GOOGLE_PLACES_PAGE_SIZE * GOOGLE_PLACES_MAX_PAGES));
      const places: GooglePlace[] = [];
      let pageToken: string | undefined;
      let more = false;
      for (let page = 0; page < GOOGLE_PLACES_MAX_PAGES; page++) {
        const data = await searchPage({
          textQuery,
          languageCode: input.language,
          pageSize: Math.min(GOOGLE_PLACES_PAGE_SIZE, maxResults - places.length),
          ...(pageToken ? { pageToken } : {}),
        }, signal);
        places.push(...(data.places ?? []));
        pageToken = typeof data.nextPageToken === "string" && data.nextPageToken ? data.nextPageToken : undefined;
        more = !!pageToken;
        if (!pageToken || places.length >= maxResults) break;
      }
      const results = parseGooglePlaces(places, location, maxResults);
      return {
        provider: "google_places",
        resolvedLocation: location,
        locationPrecision: "text_search",
        coverageNote: more || results.length >= maxResults ? "PLACES_COVERAGE_CAPPED" : "PLACES_COVERAGE_TEXT_SEARCH",
        results,
      };
    },
  };
}

const openStreetMapProvider = createOpenStreetMapProvider();
let googlePlacesProvider: { key: string; provider: BusinessSearchProvider } | null = null;

function googlePlacesFromEnv() {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (!key) return null;
  if (googlePlacesProvider?.key !== key) googlePlacesProvider = { key, provider: createGooglePlacesProvider(key) };
  return googlePlacesProvider.provider;
}

export function isGooglePlacesConfigured() {
  return !!process.env.GOOGLE_PLACES_API_KEY?.trim();
}

export function getBusinessSearchProvider(id: string): BusinessSearchProvider | null {
  if (id === "openstreetmap") return openStreetMapProvider;
  if (id === "google_places") return googlePlacesFromEnv();
  return null;
}

export const BUSINESS_SEARCH_PROVIDER_POLICY = {
  attribution: "© OpenStreetMap contributors",
  licenseUrl: "https://www.openstreetmap.org/copyright",
  maxRadiusMeters: 5_000,
  maxResults: 30,
  cacheTtlMs: 24 * 60 * 60 * 1000,
};

export const GOOGLE_PLACES_POLICY = {
  attribution: "Google Maps",
  termsUrl: "https://developers.google.com/maps/documentation/places/web-service/policies",
};
