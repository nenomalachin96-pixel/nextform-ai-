import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { request as httpsRequest } from "node:https";
import type { BusinessCandidateSiteSignals } from "@workspace/db";

const MAX_PAGE_BYTES = 900_000;
const REQUEST_TIMEOUT_MS = 8_000;
const HOST_INTERVAL_MS = 1_500;
const USER_AGENT = "NEXTFORM-AI-BusinessResearch/1.0";
const blockedHosts = new Set([
  "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "twitter.com",
  "x.com", "youtube.com", "youtu.be", "maps.google.com", "google.com",
]);

export type ScraperErrorCode =
  | "INVALID_URL"
  | "URL_NOT_ALLOWED"
  | "DNS_FAILED"
  | "ROBOTS_BLOCKED"
  | "ROBOTS_UNAVAILABLE"
  | "FETCH_TIMEOUT"
  | "FETCH_FAILED"
  | "REDIRECT_NOT_ALLOWED"
  | "CONTENT_TYPE_UNSUPPORTED"
  | "PAGE_TOO_LARGE"
  | "NO_BUSINESS_DATA"
  | "SCAN_STOPPED";

export class BusinessScraperError extends Error {
  constructor(readonly code: ScraperErrorCode) {
    super(code);
    this.name = "BusinessScraperError";
  }
}

export type ExtractedBusiness = {
  businessName: string;
  category: string | null;
  location: string | null;
  website: string;
  phone: string | null;
  email: string | null;
  socialUrls: string[];
  rating: string | null;
  reviewCount: number | null;
  leadScore: number;
  scoreReasons: string[];
  siteSignals: BusinessCandidateSiteSignals;
};

export function normalizeAuthorizedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BusinessScraperError("INVALID_URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    isIP(url.hostname) ||
    url.hostname.endsWith(".localhost") ||
    url.hostname === "localhost" ||
    isBlockedHost(url.hostname)
  ) {
    throw new BusinessScraperError("URL_NOT_ALLOWED");
  }
  url.hash = "";
  url.search = "";
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.href.length > 2048) throw new BusinessScraperError("INVALID_URL");
  return url;
}

function isBlockedHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return [...blockedHosts].some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

export function isPublicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b, c] = octets as [number, number, number, number];
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

async function publicIpv4For(hostname: string) {
  let answers: Awaited<ReturnType<typeof lookup>>[];
  try {
    answers = await lookup(hostname, { all: true, family: 4, verbatim: true });
  } catch {
    throw new BusinessScraperError("DNS_FAILED");
  }
  const addresses = answers.flat().map((answer) => answer.address).filter(isPublicIpv4);
  if (!addresses.length) throw new BusinessScraperError("URL_NOT_ALLOWED");
  return addresses[0]!;
}

type DownloadResult = { status: number; contentType: string; body: string };

async function download(url: URL, signal: AbortSignal, maxBytes: number): Promise<DownloadResult> {
  if (signal.aborted) throw new BusinessScraperError("SCAN_STOPPED");
  const address = await publicIpv4For(url.hostname);
  const pinnedLookup = ((
    _hostname: string,
    options: unknown,
    callback: unknown,
  ) => {
    const done = callback as (
      error: NodeJS.ErrnoException | null,
      addressOrAddresses: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void;
    if (typeof options === "object" && options !== null && "all" in options && options.all) {
      done(null, [{ address, family: 4 }]);
    } else {
      done(null, address, 4);
    }
  }) as unknown as LookupFunction;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: BusinessScraperError, result?: DownloadResult) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(result!);
    };
    const req = httpsRequest({
      hostname: url.hostname,
      port: 443,
      servername: url.hostname,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.7",
        "Accept-Encoding": "identity",
        Connection: "close",
      },
      lookup: pinnedLookup,
      timeout: REQUEST_TIMEOUT_MS,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > maxBytes) {
          res.destroy();
          req.destroy();
          finish(new BusinessScraperError("PAGE_TOO_LARGE"));
          return;
        }
        chunks.push(buffer);
      });
      res.on("end", () => {
        finish(undefined, {
          status: res.statusCode ?? 0,
          contentType: String(res.headers["content-type"] ?? "").toLowerCase(),
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
      res.on("error", () => finish(new BusinessScraperError(signal.aborted ? "SCAN_STOPPED" : "FETCH_FAILED")));
    });
    const abort = () => {
      req.destroy();
      finish(new BusinessScraperError("SCAN_STOPPED"));
    };
    signal.addEventListener("abort", abort, { once: true });
    req.on("timeout", () => {
      finish(new BusinessScraperError("FETCH_TIMEOUT"));
      req.destroy();
    });
    req.on("error", () => finish(new BusinessScraperError(signal.aborted ? "SCAN_STOPPED" : "FETCH_FAILED")));
    req.end();
  });
}

const hostQueues = new Map<string, Promise<void>>();
async function rateLimitedDownload(url: URL, signal: AbortSignal, maxBytes: number) {
  const key = url.hostname;
  const previous = hostQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.then(() => current);
  hostQueues.set(key, tail);
  await previous;
  try {
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new BusinessScraperError("SCAN_STOPPED"));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        reject(new BusinessScraperError("SCAN_STOPPED"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, HOST_INTERVAL_MS);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    return await download(url, signal, maxBytes);
  } finally {
    release();
    void tail.then(() => {
      if (hostQueues.get(key) === tail) hostQueues.delete(key);
    });
  }
}

export function robotsAllowsPath(text: string, path: string) {
  const rules: Array<{ allow: boolean; path: string }> = [];
  let agents: string[] = [];
  let groupRules: Array<{ allow: boolean; path: string }> = [];
  const flushGroup = () => {
    const applicable = agents.some((agent) =>
      agent === "*" || USER_AGENT.toLowerCase().includes(agent),
    );
    if (applicable) rules.push(...groupRules);
    agents = [];
    groupRules = [];
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0]?.trim();
    if (!line) continue;
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (name === "user-agent") {
      if (groupRules.length) flushGroup();
      agents.push(value.toLowerCase());
      continue;
    }
    if ((name === "allow" || name === "disallow") && agents.length) {
      if (value) groupRules.push({ allow: name === "allow", path: value });
    }
  }
  flushGroup();
  const matching = rules.filter((rule) => {
    const escaped = rule.path
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\\\$$/, "$");
    try { return new RegExp(`^${escaped}`).test(path); } catch { return path.startsWith(rule.path); }
  }).sort((a, b) => b.path.length - a.path.length);
  return matching[0]?.allow ?? true;
}

async function checkRobots(url: URL, signal: AbortSignal) {
  const robotsUrl = new URL("/robots.txt", url.origin);
  const result = await rateLimitedDownload(robotsUrl, signal, 256_000);
  if (result.status === 404 || result.status === 410) return;
  if (result.status < 200 || result.status >= 300 || !result.contentType.includes("text/plain")) {
    throw new BusinessScraperError("ROBOTS_UNAVAILABLE");
  }
  if (!robotsAllowsPath(result.body, `${url.pathname}${url.search}`)) {
    throw new BusinessScraperError("ROBOTS_BLOCKED");
  }
}

function decodeEntities(value: string) {
  return value
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function clean(value: string | null | undefined, max = 200) {
  if (!value) return null;
  const result = decodeEntities(value.replace(/<[^>]*>/g, " "))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return result ? result.slice(0, max) : null;
}

function tagAttributes(htmlTag: string) {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of htmlTag.matchAll(regex)) {
    attrs[match[1]!.toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function metaContent(html: string, key: string) {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = tagAttributes(tag[0]);
    if ((attrs.name ?? attrs.property ?? "").toLowerCase() === key.toLowerCase()) {
      return clean(attrs.content, 500);
    }
  }
  return null;
}

function jsonLdObjects(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") return;
    const object = value as Record<string, unknown>;
    out.push(object);
    if (Array.isArray(object["@graph"])) object["@graph"].forEach(visit);
    if (Array.isArray(object.itemListElement)) object.itemListElement.forEach(visit);
  };
  for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1]!.replace(/^\s*<!--|-->\s*$/g, "").trim())); } catch { /* malformed public markup is ignored */ }
  }
  return out;
}

function nestedText(value: unknown, keys: string[]): string | null {
  if (!value || typeof value !== "object") return null;
  const object = value as Record<string, unknown>;
  for (const key of keys) if (typeof object[key] === "string" && object[key]) return object[key] as string;
  return null;
}

function nestedScalar(value: unknown, keys: string[]): string | null {
  if (!value || typeof value !== "object") return null;
  const object = value as Record<string, unknown>;
  for (const key of keys) {
    const current = object[key];
    if (typeof current === "string" || typeof current === "number") return String(current);
  }
  return null;
}

function firstMatch(html: string, regex: RegExp, group = 1) {
  return regex.exec(html)?.[group] ?? null;
}

function extractContactLinks(html: string) {
  const emails = new Set<string>();
  const phones = new Set<string>();
  const socials = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = tagAttributes(match[0]).href;
    if (!href) continue;
    if (/^mailto:/i.test(href)) {
      const email = decodeURIComponent(href.slice(7).split(/[?#]/, 1)[0] ?? "").trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) emails.add(email);
    } else if (/^tel:/i.test(href)) {
      const phone = clean(decodeURIComponent(href.slice(4).split(/[?#]/, 1)[0] ?? ""), 80);
      if (phone && phone.replace(/\D/g, "").length >= 6) phones.add(phone);
    } else {
      try {
        const linked = new URL(href);
        if (linked.protocol === "https:" &&
          /(^|\.)instagram\.com$|(^|\.)tiktok\.com$/i.test(linked.hostname)) {
          linked.search = "";
          linked.hash = "";
          socials.add(linked.href.slice(0, 300));
        }
      } catch { /* relative and invalid anchors are not external social profiles */ }
    }
  }
  return {
    email: [...emails][0] ?? null,
    phone: [...phones][0] ?? null,
    socialUrls: [...socials].slice(0, 10),
  };
}

function addressLocality(value: unknown) {
  if (typeof value === "string") return clean(value);
  return nestedText(value, ["addressLocality", "addressRegion"]);
}

export function extractBusinessData(html: string, sourceUrl: string, fallbackLocation: string): ExtractedBusiness {
  const objects = jsonLdObjects(html);
  const title = firstMatch(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const businessObject = objects.find((object) => {
    const type = object["@type"];
    const values = Array.isArray(type) ? type : [type];
    return values.some((value) => typeof value === "string" &&
      /(business|organization|store|restaurant|foodestablishment|professionalservice|shop|autodealer)/i.test(value));
  });
  const structuredName = typeof businessObject?.name === "string" ? businessObject.name : null;
  const pageTitle = clean(metaContent(html, "og:site_name") ?? structuredName ?? title, 200);
  if (!pageTitle) throw new BusinessScraperError("NO_BUSINESS_DATA");
  const description = metaContent(html, "description") ?? metaContent(html, "og:description");
  const categoryValue = businessObject?.["@type"];
  const category = clean(Array.isArray(categoryValue) ? String(categoryValue[0] ?? "") : String(categoryValue ?? ""), 200);
  const address = businessObject?.address;
  const location = addressLocality(address) ?? clean(fallbackLocation, 200);
  const linkedEmail = businessObject && typeof businessObject.email === "string"
    ? clean(businessObject.email.replace(/^mailto:/i, ""), 254)?.toLowerCase() ?? null
    : null;
  const linkedPhone = businessObject && typeof businessObject.telephone === "string"
    ? clean(businessObject.telephone, 80)
    : null;
  const links = extractContactLinks(html);
  const aggregateRating = businessObject?.aggregateRating;
  const rawRating = nestedScalar(aggregateRating, ["ratingValue"]);
  const ratingNumber = rawRating ? Number(rawRating) : NaN;
  const rating = Number.isFinite(ratingNumber) && ratingNumber >= 0 && ratingNumber <= 5
    ? ratingNumber.toFixed(1)
    : null;
  const rawReviewCount = nestedScalar(aggregateRating, ["reviewCount", "ratingCount"]);
  const parsedReviewCount = rawReviewCount ? Number.parseInt(rawReviewCount, 10) : NaN;
  const reviewCount = Number.isSafeInteger(parsedReviewCount) && parsedReviewCount >= 0 ? parsedReviewCount : null;
  const h1 = clean(firstMatch(html, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i), 200);
  const language = firstMatch(html, /<html\b[^>]*\blang\s*=\s*["']([^"']+)/i);
  const hasContactLink = links.email !== null || links.phone !== null;
  const scoreReasons: string[] = [];
  let leadScore = 0;
  const add = (reason: string, points: number) => { scoreReasons.push(reason); leadScore += points; };
  add("public_site", 20);
  if (description) add("meta_description", 15);
  if (h1) add("page_heading", 10);
  if (hasContactLink || linkedEmail || linkedPhone) add("contact_path", 20);
  if (links.email || linkedEmail) add("public_email", 10);
  if (links.phone || linkedPhone) add("public_phone", 10);
  if (links.socialUrls.length) add("social_links", 10);
  if (rating !== null && reviewCount !== null) add("rating_data", 5);

  let source: URL;
  try { source = new URL(sourceUrl); } catch { throw new BusinessScraperError("INVALID_URL"); }
  const siteSignals: BusinessCandidateSiteSignals = {
    pageTitle,
    metaDescription: description,
    hasH1: !!h1,
    hasViewport: /<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html),
    hasContactLink,
    language: clean(language, 20),
    https: true,
  };
  return {
    businessName: pageTitle,
    category,
    location,
    website: source.origin,
    phone: links.phone ?? linkedPhone,
    email: links.email ?? linkedEmail,
    socialUrls: links.socialUrls,
    rating,
    reviewCount,
    leadScore: Math.min(100, leadScore),
    scoreReasons,
    siteSignals,
  };
}

export async function scrapeAuthorizedBusinessUrl(
  rawUrl: string,
  fallbackLocation: string,
  signal: AbortSignal,
): Promise<ExtractedBusiness & { sourceUrl: string }> {
  const url = normalizeAuthorizedUrl(rawUrl);
  await checkRobots(url, signal);
  const result = await rateLimitedDownload(url, signal, MAX_PAGE_BYTES);
  if (result.status >= 300 && result.status < 400) throw new BusinessScraperError("REDIRECT_NOT_ALLOWED");
  if (result.status < 200 || result.status >= 300) throw new BusinessScraperError("FETCH_FAILED");
  if (!result.contentType.includes("text/html") && !result.contentType.includes("application/xhtml+xml")) {
    throw new BusinessScraperError("CONTENT_TYPE_UNSUPPORTED");
  }
  return {
    ...extractBusinessData(result.body, url.href, fallbackLocation),
    sourceUrl: url.href,
  };
}
