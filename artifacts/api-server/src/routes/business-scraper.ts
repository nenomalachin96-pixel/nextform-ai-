import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, gte, ilike, inArray, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  businessScraperAudit,
  businessScraperCandidates,
  businessScraperProviderCache,
  businessScraperProviderLimits,
  businessScraperScans,
  businessScraperTargets,
  acquisitionStrategies,
  db,
  leadInbox,
  leadInboxMessages,
  type BusinessCandidateAnalysis,
  type BusinessScraperScan,
} from "@workspace/db";
import {
  AnalyzeBusinessScraperCandidateBody,
  AnalyzeBusinessScraperCandidateParams,
  AnalyzeBusinessScraperCandidateResponse,
  CreateBusinessScraperScanBody,
  CreateBusinessScraperScanResponse,
  GetBusinessScraperQuotaResponse,
  GetBusinessScraperProvidersResponse,
  GetBusinessScraperScanParams,
  GetBusinessScraperScanResponse,
  ImportBusinessScraperCandidateBody,
  ImportBusinessScraperCandidateParams,
  ImportBusinessScraperCandidateResponse,
  ListBusinessScraperScansQueryParams,
  ListBusinessScraperScansResponse,
  RetryBusinessScraperScanParams,
  RetryBusinessScraperScanResponse,
  StopBusinessScraperScanParams,
  StopBusinessScraperScanResponse,
} from "@workspace/api-zod";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { DEFAULT_AGENT_CHAT_MODEL, getAiModel } from "../lib/aiModels";
import { openAIProvider, runMetered } from "../lib/aiProvider";
import { BusinessScraperError, normalizeAuthorizedUrl, scrapeAuthorizedBusinessUrl } from "../lib/businessScraper";
import {
  BUSINESS_SEARCH_PROVIDER_POLICY,
  GOOGLE_PLACES_POLICY,
  BusinessProviderError,
  availableOsmCategories,
  isGooglePlacesConfigured,
  recordBusinessProviderHealth,
  getBusinessProviderHealth,
  getBusinessSearchProvider,
  mapBusinessCategory,
  type BusinessSearchResult,
  type SearchProviderId,
} from "../lib/businessSearchProviders";
import { logger } from "../lib/logger";
import { linkScraperCandidateToLead } from "../lib/leadAcquisitionProvenance";
import { fail, settings, userLock } from "../lib/workspace";

const router: IRouter = Router();
router.use(privateAccess);

const DEFAULT_SCAN_LIMIT_PER_HOUR = 20;
/** Searches per user per hour; override with BUSINESS_SCRAPER_SCANS_PER_HOUR (1-200). */
function scanLimitPerHour() {
  const configured = Number(process.env.BUSINESS_SCRAPER_SCANS_PER_HOUR);
  return Number.isInteger(configured) && configured >= 1 && configured <= 200 ? configured : DEFAULT_SCAN_LIMIT_PER_HOUR;
}
const MAX_URLS_PER_SCAN = 10;
const MAX_OSM_RESULTS = BUSINESS_SEARCH_PROVIDER_POLICY.maxResults;
const WINDOW_MS = 60 * 60 * 1000;
const activeControllers = new Map<string, AbortController>();
const SAFE_AI_ERRORS = new Set([
  "OPENAI_NOT_CONFIGURED", "OPENAI_CREDENTIALS", "OPENAI_ACCESS_DENIED",
  "OPENAI_QUOTA_INSUFFICIENT", "OPENAI_RATE_LIMIT", "OPENAI_MODEL_UNAVAILABLE",
  "OPENAI_REQUEST_REJECTED", "OPENAI_PROVIDER_ERROR", "OPENAI_INVALID_RESPONSE",
  "OPENAI_RESPONSE_FORMAT", "OPENAI_EMPTY_RESPONSE", "OPENAI_TRUNCATED",
  "OPENAI_REFUSAL", "OPENAI_USAGE_MISSING", "AI_TIMEOUT", "AI_INPUT_LIMIT",
  "AI_MONTHLY_TOKEN_LIMIT", "AI_PROVIDER_UNAVAILABLE", "LOCAL_RATE_LIMIT", "AI_OUTPUT_INVALID_JSON",
  "AI_OUTPUT_LANGUAGE_INVALID", "OSM_UNSUPPORTED_CATEGORY", "OSM_LOCATION_NOT_FOUND",
  "OSM_RATE_LIMIT", "OSM_PROVIDER_UNAVAILABLE", "OSM_PROVIDER_TIMEOUT", "OSM_RESPONSE_INVALID", "OSM_RESPONSE_TOO_LARGE",
  "OSM_AREA_TOO_LARGE", "OSM_SEARCH_STOPPED", "OSM_PROVIDER_NOT_CONFIGURED", "OSM_RESULT_LIMIT",
  "BUSINESS_SCRAPER_PROVIDER_UNAVAILABLE", "BUSINESS_SCRAPER_URLS_NOT_ALLOWED_FOR_PROVIDER",
  "BUSINESS_SCRAPER_TERMS_REQUIRED",
]);

function safeErrorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
  return SAFE_AI_ERRORS.has(code) ? code : "AI_REQUEST_FAILED";
}

function candidateResponse(row: typeof businessScraperCandidates.$inferSelect) {
  return {
    id: row.id,
    scanId: row.scanId,
    targetId: row.targetId,
    businessName: row.businessName,
    category: row.category,
    location: row.location,
    sourceUrl: row.sourceUrl,
    sourceProvider: row.sourceProvider,
    externalId: row.externalId,
    latitude: row.latitude,
    longitude: row.longitude,
    locationPrecision: row.locationPrecision,
    website: row.website,
    phone: row.phone,
    email: row.email,
    socialUrls: row.socialUrls,
    siteSignals: row.siteSignals,
    rating: row.rating,
    reviewCount: row.reviewCount,
    leadScore: row.leadScore,
    scoreReasons: row.scoreReasons,
    analysis: row.analysis,
    status: row.status,
    importedLeadId: row.importedLeadId,
    collectedAt: row.collectedAt.toISOString(),
  };
}

function targetResponse(row: typeof businessScraperTargets.$inferSelect) {
  return {
    id: row.id,
    sourceUrl: row.sourceUrl,
    sourceProvider: row.sourceProvider,
    externalId: row.externalId,
    latitude: row.latitude,
    longitude: row.longitude,
    locationPrecision: row.locationPrecision,
    status: row.status,
    attempts: row.attempts,
    errorCode: row.errorCode,
    candidateId: row.candidateId,
  };
}

async function ownedScan(uid: string, scanId: string) {
  const [scan] = await db.select().from(businessScraperScans).where(and(
    eq(businessScraperScans.userId, uid),
    eq(businessScraperScans.id, scanId),
  ));
  if (!scan) fail(404, "NOT_FOUND");
  return scan;
}

async function summary(uid: string, scan: BusinessScraperScan) {
  const targets = await db.select().from(businessScraperTargets).where(and(
    eq(businessScraperTargets.userId, uid),
    eq(businessScraperTargets.scanId, scan.id),
  ));
  const [candidateTotal] = await db.select({ count: sql<number>`count(*)::int` })
    .from(businessScraperCandidates).where(and(
      eq(businessScraperCandidates.userId, uid),
      eq(businessScraperCandidates.scanId, scan.id),
    ));
  return {
    id: scan.id,
    sector: scan.sector,
    niche: scan.niche,
    location: scan.location,
    acquisitionStrategyId: scan.acquisitionStrategyId,
    provider: scan.provider,
    areaShape: scan.areaShape,
    radiusMeters: scan.radiusMeters,
    maxResults: scan.maxResults,
    language: scan.language,
    resolvedLocation: scan.resolvedLocation,
    locationPrecision: scan.locationPrecision,
    coverageNote: scan.coverageNote,
    cacheHit: scan.cacheHit > 0,
    status: scan.status,
    targetCount: scan.targetCount,
    completedCount: targets.filter((target) => target.status === "completed").length,
    failedCount: targets.filter((target) => target.status === "failed").length,
    candidateCount: Number(candidateTotal?.count ?? 0),
    startedAt: scan.startedAt?.toISOString() ?? null,
    completedAt: scan.completedAt?.toISOString() ?? null,
    createdAt: scan.createdAt.toISOString(),
  };
}

async function scanDetail(uid: string, scan: BusinessScraperScan) {
  const [targets, candidates, audit] = await Promise.all([
    db.select().from(businessScraperTargets).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scan.id),
    )).orderBy(businessScraperTargets.createdAt),
    db.select().from(businessScraperCandidates).where(and(
      eq(businessScraperCandidates.userId, uid),
      eq(businessScraperCandidates.scanId, scan.id),
    )).orderBy(desc(businessScraperCandidates.collectedAt)),
    db.select().from(businessScraperAudit).where(and(
      eq(businessScraperAudit.userId, uid),
      eq(businessScraperAudit.scanId, scan.id),
    )).orderBy(desc(businessScraperAudit.createdAt)).limit(100),
  ]);
  return GetBusinessScraperScanResponse.parse({
    scan: await summary(uid, scan),
    targets: targets.map(targetResponse),
    candidates: candidates.map(candidateResponse),
    audit: audit.map((event) => ({
      action: event.action,
      createdAt: event.createdAt.toISOString(),
      details: event.details,
    })),
  });
}

async function audit(
  uid: string,
  action: string,
  scanId: string | null,
  candidateId: string | null = null,
  details: Record<string, string | number | boolean | null> = {},
) {
  await db.insert(businessScraperAudit).values({
    userId: uid,
    id: randomUUID(),
    scanId,
    candidateId,
    action,
    details,
    createdAt: new Date(),
  });
}

function normalizeEmail(value?: string | null) {
  return value?.normalize("NFKC").trim().toLocaleLowerCase() || null;
}

function normalizePhone(value?: string | null) {
  if (!value) return null;
  const trimmed = value.normalize("NFKC").trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 6) return null;
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits;
}

function normalizeBusinessText(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function businessFingerprint(input: {
  website?: string | null;
  phone?: string | null;
  companyName: string;
  location?: string | null;
}) {
  let domain = "";
  try { domain = new URL(input.website ?? "").hostname.toLowerCase().replace(/^www\./, ""); } catch { /* use other keys */ }
  const identity = domain
    ? `domain:${domain}`
    : normalizePhone(input.phone)
      ? `phone:${normalizePhone(input.phone)}`
      : `name:${normalizeBusinessText(input.companyName)}|location:${normalizeBusinessText(input.location ?? "")}`;
  return createHash("sha256").update(identity).digest("hex");
}

function publicMessage(input: {
  businessName: string;
  sourceUrl: string;
  website: string | null;
  category: string | null;
  location: string | null;
  rating: string | null;
  reviewCount: number | null;
  collectedAt: Date;
  notes: string | null;
}) {
  const parts = [
    "Scheda pubblica da verificare manualmente.",
    `Fonte: ${input.sourceUrl}`,
    input.website && input.website !== input.sourceUrl ? `Sito: ${input.website}` : "",
    input.category ? `Categoria visibile: ${input.category}` : "",
    input.location ? `Località: ${input.location}` : "",
    input.rating && input.reviewCount !== null
      ? `Valutazione pubblica: ${input.rating}/5 (${input.reviewCount} recensioni)`
      : "",
    `Raccolta: ${input.collectedAt.toISOString()}.`,
    input.notes?.trim() ? `Note: ${input.notes.trim()}` : "",
  ].filter(Boolean);
  return parts.join("\n").slice(0, 8000);
}

async function quotaFor(uid: string) {
  const windowStart = new Date(Date.now() - WINDOW_MS);
  const rows = await db.select({ createdAt: businessScraperScans.createdAt })
    .from(businessScraperScans).where(and(
      eq(businessScraperScans.userId, uid),
      gte(businessScraperScans.createdAt, windowStart),
    )).orderBy(businessScraperScans.createdAt);
  const resetAt = rows.length ? new Date(rows[0]!.createdAt.getTime() + WINDOW_MS) : new Date();
  return GetBusinessScraperQuotaResponse.parse({
    limit: scanLimitPerHour(),
    remaining: Math.max(0, scanLimitPerHour() - rows.length),
    resetAt: resetAt.toISOString(),
    maxUrlsPerScan: MAX_URLS_PER_SCAN,
    maxOsmResults: MAX_OSM_RESULTS,
    aiAvailable: openAIProvider.configured(),
    osmAvailable: !!getBusinessSearchProvider("openstreetmap"),
    googlePlacesAvailable: isGooglePlacesConfigured(),
  });
}

async function waitForProviderSlot(provider: "nominatim" | "overpass", signal: AbortSignal) {
  const intervalMs = provider === "nominatim" ? 1_100 : 5_000;
  while (true) {
    if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
    let waitMs = 0;
    await db.transaction(async (tx) => {
      await tx.insert(businessScraperProviderLimits).values({
        provider,
        nextAllowedAt: new Date(0),
        updatedAt: new Date(),
      }).onConflictDoNothing();
      const [slot] = await tx.select().from(businessScraperProviderLimits)
        .where(eq(businessScraperProviderLimits.provider, provider))
        .for("update");
      if (!slot) throw new BusinessProviderError("OSM_PROVIDER_UNAVAILABLE");
      const now = new Date();
      waitMs = Math.max(0, slot.nextAllowedAt.getTime() - now.getTime());
      if (!waitMs) {
        await tx.update(businessScraperProviderLimits).set({
          nextAllowedAt: new Date(now.getTime() + intervalMs),
          updatedAt: now,
        }).where(eq(businessScraperProviderLimits.provider, provider));
      }
    });
    if (!waitMs) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, waitMs);
      const abort = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        reject(new BusinessProviderError("OSM_SEARCH_STOPPED"));
      };
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}

function searchProviderOf(scan: BusinessScraperScan): SearchProviderId {
  return scan.provider === "google_places" ? "google_places" : "openstreetmap";
}

function osmCacheKey(scan: BusinessScraperScan) {
  const normalized = JSON.stringify({
    provider: "openstreetmap",
    sector: scan.sector.normalize("NFKC").trim().toLocaleLowerCase(),
    niche: scan.niche.normalize("NFKC").trim().toLocaleLowerCase(),
    location: scan.location.normalize("NFKC").trim().toLocaleLowerCase(),
    shape: scan.areaShape ?? "radius",
    radius: scan.radiusMeters ?? 1_000,
    maxResults: scan.maxResults,
    language: scan.language,
  });
  return createHash("sha256").update(normalized).digest("hex");
}

function isOsmSearchResult(value: unknown): value is BusinessSearchResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Partial<BusinessSearchResult>;
  return result.provider === "openstreetmap" &&
    typeof result.resolvedLocation === "string" &&
    typeof result.locationPrecision === "string" &&
    typeof result.coverageNote === "string" &&
    Array.isArray(result.results);
}

async function getProviderSearchResult(scan: BusinessScraperScan, signal: AbortSignal) {
  if (searchProviderOf(scan) === "google_places") {
    // Google Maps Platform terms do not allow caching Places content, so every scan asks Google directly.
    const provider = getBusinessSearchProvider("google_places");
    if (!provider) throw new BusinessProviderError("PLACES_NOT_CONFIGURED");
    const result = await provider.search({
      sector: scan.sector,
      niche: scan.niche,
      location: scan.location,
      areaShape: "radius",
      radiusMeters: 1_000,
      maxResults: scan.maxResults,
      language: scan.language,
    }, signal);
    if (signal.aborted) throw new BusinessProviderError("PLACES_SEARCH_STOPPED");
    return { result, cacheHit: false };
  }
  return getOsmSearchResult(scan, signal);
}

async function getOsmSearchResult(scan: BusinessScraperScan, signal: AbortSignal) {
  const cacheKey = osmCacheKey(scan);
  const now = new Date();
  const [cached] = await db.select().from(businessScraperProviderCache).where(and(
    eq(businessScraperProviderCache.cacheKey, cacheKey),
    eq(businessScraperProviderCache.provider, "openstreetmap"),
    gt(businessScraperProviderCache.expiresAt, now),
  )).limit(1);
  if (cached && isOsmSearchResult(cached.payload)) {
    return { result: cached.payload, cacheHit: true };
  }
  if (cached) {
    await db.delete(businessScraperProviderCache)
      .where(eq(businessScraperProviderCache.cacheKey, cacheKey));
  }
  const provider = getBusinessSearchProvider("openstreetmap");
  if (!provider) throw new BusinessProviderError("OSM_PROVIDER_NOT_CONFIGURED");
  const result = await provider.search({
    sector: scan.sector,
    niche: scan.niche,
    location: scan.location,
    areaShape: scan.areaShape ?? "radius",
    radiusMeters: scan.radiusMeters ?? 1_000,
    maxResults: scan.maxResults,
    language: scan.language,
    reserveProviderSlot: waitForProviderSlot,
  }, signal);
  if (signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
  await db.insert(businessScraperProviderCache).values({
    cacheKey,
    provider: "openstreetmap",
    payload: result,
    expiresAt: new Date(Date.now() + BUSINESS_SEARCH_PROVIDER_POLICY.cacheTtlMs),
    createdAt: new Date(),
  }).onConflictDoUpdate({
    target: businessScraperProviderCache.cacheKey,
    set: {
      payload: result,
      expiresAt: new Date(Date.now() + BUSINESS_SEARCH_PROVIDER_POLICY.cacheTtlMs),
      createdAt: new Date(),
    },
  });
  return { result, cacheHit: false };
}

async function updateScanStatus(uid: string, scanId: string, status: BusinessScraperScan["status"], completedAt?: Date | null) {
  await db.update(businessScraperScans).set({
    status,
    ...(completedAt !== undefined ? { completedAt } : {}),
  }).where(and(
    eq(businessScraperScans.userId, uid),
    eq(businessScraperScans.id, scanId),
  ));
}

function errorCode(error: unknown) {
  if (error instanceof BusinessScraperError) return error.code;
  if (error instanceof BusinessProviderError) return error.code;
  return "FETCH_FAILED";
}

function fingerprintForCandidate(candidate: typeof businessScraperCandidates.$inferSelect) {
  return businessFingerprint({
    website: candidate.website,
    phone: candidate.phone,
    companyName: candidate.businessName,
    location: candidate.location,
  });
}

async function processProviderScan(uid: string, scan: BusinessScraperScan, controller: AbortController) {
  const providerId = searchProviderOf(scan);
  const [target] = await db.select().from(businessScraperTargets).where(and(
    eq(businessScraperTargets.userId, uid),
    eq(businessScraperTargets.scanId, scan.id),
    eq(businessScraperTargets.sourceProvider, providerId),
    inArray(businessScraperTargets.status, ["queued", "failed"]),
  )).orderBy(businessScraperTargets.createdAt).limit(1);
  if (!target) {
    await updateScanStatus(uid, scan.id, "failed", new Date());
    await audit(uid, "provider_search_failed", scan.id, null, { errorCode: "OSM_RESPONSE_INVALID" });
    return;
  }

  await db.update(businessScraperScans).set({
    status: "running", startedAt: new Date(), completedAt: null,
  }).where(and(eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scan.id)));
  await db.update(businessScraperTargets).set({
    status: "running",
    attempts: target.attempts + 1,
    errorCode: null,
    updatedAt: new Date(),
  }).where(and(
    eq(businessScraperTargets.userId, uid),
    eq(businessScraperTargets.id, target.id),
  ));
  await audit(uid, "provider_search_started", scan.id, null, {
    provider: providerId,
    radiusMeters: scan.radiusMeters ?? null,
    maxResults: scan.maxResults,
  });

  try {
    const provider = getBusinessSearchProvider(providerId);
    if (!provider) {
      throw new BusinessProviderError(providerId === "google_places" ? "PLACES_NOT_CONFIGURED" : "OSM_PROVIDER_NOT_CONFIGURED");
    }
    await audit(uid, "provider_availability_check_started", scan.id, null, { provider: providerId });
    await provider.checkAvailability({
      location: scan.location,
      language: scan.language,
      reserveProviderSlot: waitForProviderSlot,
    }, controller.signal);
    await audit(uid, "provider_availability_check_passed", scan.id, null, { provider: providerId });
    const { result, cacheHit } = await getProviderSearchResult(scan, controller.signal);
    const existingIds = result.results.length
      ? await db.select({ externalId: businessScraperCandidates.externalId })
        .from(businessScraperCandidates).where(and(
          eq(businessScraperCandidates.userId, uid),
          eq(businessScraperCandidates.sourceProvider, providerId),
          inArray(businessScraperCandidates.externalId, result.results.map((business) => business.externalId)),
        ))
      : [];
    const existing = new Set(existingIds.map((row) => row.externalId).filter((id): id is string => !!id));

    if (controller.signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
    await db.transaction(async (tx) => {
      for (const business of result.results) {
        if (controller.signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
        if (existing.has(business.externalId)) {
          await tx.insert(businessScraperAudit).values({
            userId: uid,
            id: randomUUID(),
            scanId: scan.id,
            action: "candidate_deduplicated",
            details: { sourceProvider: providerId, externalId: business.externalId },
            createdAt: new Date(),
          });
          continue;
        }
        const [candidate] = await tx.insert(businessScraperCandidates).values({
          userId: uid,
          id: randomUUID(),
          scanId: scan.id,
          targetId: target.id,
          businessName: business.businessName,
          category: business.category,
          location: business.location,
          sourceUrl: business.sourceUrl,
          sourceProvider: providerId,
          externalId: business.externalId,
          latitude: business.latitude,
          longitude: business.longitude,
          locationPrecision: business.locationPrecision,
          website: business.website,
          phone: business.phone,
          email: business.email,
          socialUrls: [],
          siteSignals: {
            pageTitle: business.businessName,
            metaDescription: null,
            hasH1: false,
            hasViewport: false,
            hasContactLink: !!business.phone || !!business.email,
            language: scan.language,
            https: business.website?.startsWith("https:") ?? false,
          },
          rating: business.rating ?? null,
          reviewCount: business.reviewCount ?? null,
          leadScore: business.leadScore,
          scoreReasons: business.scoreReasons,
          analysis: null,
          collectedAt: new Date(),
        }).onConflictDoNothing().returning();
        await tx.insert(businessScraperAudit).values({
          userId: uid,
          id: randomUUID(),
          scanId: scan.id,
          candidateId: candidate?.id ?? null,
          action: candidate ? "candidate_created" : "candidate_deduplicated",
          details: candidate
            ? { sourceProvider: providerId, externalId: business.externalId, leadScore: business.leadScore }
            : { sourceProvider: providerId, externalId: business.externalId },
          createdAt: new Date(),
        });
      }
      if (controller.signal.aborted) throw new BusinessProviderError("OSM_SEARCH_STOPPED");
      await tx.update(businessScraperTargets).set({
        status: "completed",
        errorCode: null,
        updatedAt: new Date(),
      }).where(and(
        eq(businessScraperTargets.userId, uid),
        eq(businessScraperTargets.id, target.id),
      ));
      await tx.update(businessScraperScans).set({
        targetCount: 1,
        resolvedLocation: result.resolvedLocation,
        locationPrecision: result.locationPrecision,
        coverageNote: result.coverageNote,
        cacheHit: cacheHit ? 1 : 0,
        status: "completed",
        completedAt: new Date(),
      }).where(and(eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scan.id)));
      await tx.insert(businessScraperAudit).values({
        userId: uid,
        id: randomUUID(),
        scanId: scan.id,
        action: cacheHit ? "provider_cache_hit" : "provider_search_completed",
        details: { provider: providerId, resultCount: result.results.length, cacheHit },
        createdAt: new Date(),
      });
    });
  } catch (error) {
    const code = errorCode(error);
    const stopped = controller.signal.aborted || code === "OSM_SEARCH_STOPPED" || code === "PLACES_SEARCH_STOPPED";
    if (!stopped && code.startsWith("OSM_") && code !== "OSM_LOCATION_NOT_FOUND" && code !== "OSM_UNSUPPORTED_CATEGORY") {
      recordBusinessProviderHealth("unavailable", code as import("../lib/businessSearchProviders").BusinessProviderErrorCode);
    }
    await db.update(businessScraperTargets).set({
      status: stopped ? "stopped" : "failed",
      errorCode: stopped ? null : code,
      updatedAt: new Date(),
    }).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.id, target.id),
    ));
    await updateScanStatus(uid, scan.id, stopped ? "stopped" : "failed", new Date());
    await audit(uid, stopped ? "scan_stopped" : "provider_search_failed", scan.id, null, {
      provider: providerId,
      ...(stopped ? {} : { errorCode: code }),
    });
    if (!stopped) logger.warn({ scanId: scan.id, errorCode: code }, "Business search provider failed");
  }
}

async function processScan(uid: string, scanId: string, controller: AbortController) {
  try {
    const [scan] = await db.select().from(businessScraperScans).where(and(
      eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scanId),
    ));
    if (!scan) return;
    if (scan.provider === "openstreetmap" || scan.provider === "google_places") {
      await processProviderScan(uid, scan, controller);
      return;
    }
    if (controller.signal.aborted) {
      await db.update(businessScraperTargets).set({ status: "stopped", updatedAt: new Date() }).where(and(
        eq(businessScraperTargets.userId, uid),
        eq(businessScraperTargets.scanId, scanId),
        inArray(businessScraperTargets.status, ["queued", "running"]),
      ));
      await updateScanStatus(uid, scanId, "stopped", new Date());
      await audit(uid, "scan_stopped", scanId);
      return;
    }
    await db.update(businessScraperScans).set({
      status: "running",
      startedAt: new Date(),
      completedAt: null,
    }).where(and(eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scanId)));

    const targets = await db.select().from(businessScraperTargets).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scanId),
      eq(businessScraperTargets.status, "queued"),
    )).orderBy(businessScraperTargets.createdAt);
    for (const target of targets) {
      if (controller.signal.aborted) break;
      await db.update(businessScraperTargets).set({
        status: "running",
        attempts: target.attempts + 1,
        errorCode: null,
        updatedAt: new Date(),
      }).where(and(eq(businessScraperTargets.userId, uid), eq(businessScraperTargets.id, target.id)));
      try {
        const sourceUrl = target.sourceUrl;
        if (!sourceUrl) throw new BusinessScraperError("URL_NOT_ALLOWED");
        const extracted = await scrapeAuthorizedBusinessUrl(sourceUrl, scan.location, controller.signal);
        if (controller.signal.aborted) throw new BusinessScraperError("SCAN_STOPPED");
        const sameScan = await db.select().from(businessScraperCandidates).where(and(
          eq(businessScraperCandidates.userId, uid),
          eq(businessScraperCandidates.scanId, scanId),
        ));
        const dedupeKey = businessFingerprint({
          website: extracted.website,
          phone: extracted.phone,
          companyName: extracted.businessName,
          location: extracted.location,
        });
        const existing = sameScan.find((candidate) => fingerprintForCandidate(candidate) === dedupeKey);
        let candidateId = existing?.id ?? randomUUID();
        if (!existing) {
          const collectedAt = new Date();
          const [candidate] = await db.insert(businessScraperCandidates).values({
            userId: uid,
            id: candidateId,
            scanId,
            targetId: target.id,
            businessName: extracted.businessName,
            category: extracted.category,
            location: extracted.location,
            sourceUrl,
            website: extracted.website,
            phone: extracted.phone,
            email: extracted.email,
            socialUrls: extracted.socialUrls,
            siteSignals: extracted.siteSignals,
            rating: extracted.rating,
            reviewCount: extracted.reviewCount,
            leadScore: extracted.leadScore,
            scoreReasons: extracted.scoreReasons,
            collectedAt,
          }).returning();
          if (!candidate) throw new Error("candidate insert failed");
        }
        await db.update(businessScraperTargets).set({
          status: "completed",
          candidateId,
          errorCode: null,
          updatedAt: new Date(),
        }).where(and(eq(businessScraperTargets.userId, uid), eq(businessScraperTargets.id, target.id)));
        await audit(uid, existing ? "candidate_deduplicated" : "candidate_created", scanId, candidateId, {
          duplicate: !!existing,
        });
      } catch (error) {
        const code = errorCode(error);
        if (code === "SCAN_STOPPED" || controller.signal.aborted) {
          await db.update(businessScraperTargets).set({
            status: "stopped",
            errorCode: null,
            updatedAt: new Date(),
          }).where(and(eq(businessScraperTargets.userId, uid), eq(businessScraperTargets.id, target.id)));
          break;
        }
        await db.update(businessScraperTargets).set({
          status: "failed",
          errorCode: code,
          updatedAt: new Date(),
        }).where(and(eq(businessScraperTargets.userId, uid), eq(businessScraperTargets.id, target.id)));
        await audit(uid, "target_failed", scanId, null, { errorCode: code });
      }
    }

    const remaining = await db.select().from(businessScraperTargets).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scanId),
      inArray(businessScraperTargets.status, ["queued", "running"]),
    ));
    if (controller.signal.aborted || remaining.length) {
      await db.update(businessScraperTargets).set({ status: "stopped", updatedAt: new Date() }).where(and(
        eq(businessScraperTargets.userId, uid),
        eq(businessScraperTargets.scanId, scanId),
        inArray(businessScraperTargets.status, ["queued", "running"]),
      ));
    }
    const targetRows = await db.select().from(businessScraperTargets).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scanId),
    ));
    const completedCount = targetRows.filter((row) => row.status === "completed").length;
    const failedCount = targetRows.filter((row) => row.status === "failed").length;
    const stoppedCount = targetRows.filter((row) => row.status === "stopped").length;
    const status = stoppedCount
      ? "stopped"
      : failedCount === targetRows.length ? "failed"
        : failedCount ? "partial" : "completed";
    await updateScanStatus(uid, scanId, status, new Date());
    await audit(uid, status === "stopped" ? "scan_stopped" : "scan_completed", scanId, null, {
      completedCount, failedCount, stoppedCount,
    });
  } catch (error) {
    const code = errorCode(error);
    logger.warn({ scanId, errorCode: code }, "Business scraper scan failed");
    await updateScanStatus(uid, scanId, controller.signal.aborted ? "stopped" : "failed", new Date());
    await audit(uid, controller.signal.aborted ? "scan_stopped" : "scan_failed", scanId, null, { errorCode: code });
  } finally {
    if (activeControllers.get(scanId) === controller) activeControllers.delete(scanId);
  }
}

function startScan(uid: string, scanId: string) {
  if (activeControllers.has(scanId)) return;
  const controller = new AbortController();
  activeControllers.set(scanId, controller);
  void processScan(uid, scanId, controller);
}

router.get("/business-scraper/quota", async (req, res): Promise<void> => {
  res.json(await quotaFor(userId(req)));
});

router.get("/business-scraper/providers", async (_req, res): Promise<void> => {
  const health = getBusinessProviderHealth();
  res.json(GetBusinessScraperProvidersResponse.parse({
    providers: [
      {
        id: "openstreetmap",
        status: getBusinessSearchProvider("openstreetmap") ? "available" : "not_connected",
        authMethod: "public_api",
        attribution: BUSINESS_SEARCH_PROVIDER_POLICY.attribution,
        attributionUrl: BUSINESS_SEARCH_PROVIDER_POLICY.licenseUrl,
        availability: health.availability,
        checkedAt: health.checkedAt,
        errorCode: health.errorCode,
      },
      {
        id: "google_places",
        status: isGooglePlacesConfigured() ? "available" : "not_connected",
        authMethod: "api_key",
        attribution: GOOGLE_PLACES_POLICY.attribution,
        attributionUrl: GOOGLE_PLACES_POLICY.termsUrl,
        availability: "unknown",
        checkedAt: null,
        errorCode: null,
      },
    ],
    categories: availableOsmCategories(),
    maxRadiusMeters: BUSINESS_SEARCH_PROVIDER_POLICY.maxRadiusMeters,
    maxResults: BUSINESS_SEARCH_PROVIDER_POLICY.maxResults,
  }));
});

router.get("/business-scraper/scans", async (req, res): Promise<void> => {
  const uid = userId(req);
  const query = ListBusinessScraperScansQueryParams.parse(req.query);
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 10;
  const conditions = [eq(businessScraperScans.userId, uid)];
  if (query.search?.trim()) {
    const term = `%${query.search.trim()}%`;
    conditions.push(or(
      ilike(businessScraperScans.sector, term),
      ilike(businessScraperScans.niche, term),
      ilike(businessScraperScans.location, term),
    )!);
  }
  const [count] = await db.select({ value: sql<number>`count(*)::int` })
    .from(businessScraperScans).where(and(...conditions));
  const rows = await db.select().from(businessScraperScans).where(and(...conditions))
    .orderBy(desc(businessScraperScans.createdAt))
    .limit(pageSize).offset((page - 1) * pageSize);
  const items = await Promise.all(rows.map((row) => summary(uid, row)));
  res.json(ListBusinessScraperScansResponse.parse({
    items, page, pageSize, total: Number(count?.value ?? 0),
  }));
});

router.post("/business-scraper/scans", async (req, res): Promise<void> => {
  const uid = userId(req);
  const input = CreateBusinessScraperScanBody.parse(req.body);
  const provider = input.provider ?? "authorized_urls";
  const language = input.language ?? "it";
  const urls = provider === "authorized_urls" ? input.urls ?? [] : [];
  const areaShape = input.areaShape ?? "radius";
  const radiusMeters = input.radiusMeters ?? 1_000;
  const maxResults = input.maxResults ?? 10;
  const acquisitionStrategyId = input.acquisitionStrategyId?.trim() || null;

  if (provider !== "authorized_urls" && provider !== "openstreetmap" && provider !== "google_places") {
    fail(400, "BUSINESS_SCRAPER_PROVIDER_UNAVAILABLE");
  }
  const searchProvider = provider === "authorized_urls" ? null : provider;
  if (!input.termsConfirmed) fail(400, "BUSINESS_SCRAPER_TERMS_REQUIRED");
  if (provider === "authorized_urls") {
    if (!urls.length || urls.length > MAX_URLS_PER_SCAN) fail(400, "BUSINESS_SCRAPER_URL_LIMIT");
    for (let index = 0; index < urls.length; index++) {
      try {
        urls[index] = normalizeAuthorizedUrl(urls[index]!).href;
      } catch (error) {
        if (error instanceof BusinessScraperError) fail(400, error.code);
        throw error;
      }
    }
    if (new Set(urls).size !== urls.length) fail(400, "BUSINESS_SCRAPER_DUPLICATE_URL");
  } else {
    if (input.urls?.length) fail(400, "BUSINESS_SCRAPER_URLS_NOT_ALLOWED_FOR_PROVIDER");
    if (!getBusinessSearchProvider(provider)) {
      fail(503, provider === "google_places" ? "PLACES_NOT_CONFIGURED" : "OSM_PROVIDER_NOT_CONFIGURED");
    }
    if (provider === "openstreetmap") {
      if (!mapBusinessCategory(input.sector, input.niche)) fail(400, "OSM_UNSUPPORTED_CATEGORY");
      if (!Number.isInteger(radiusMeters) || radiusMeters < 250 || radiusMeters > BUSINESS_SEARCH_PROVIDER_POLICY.maxRadiusMeters) {
        fail(400, "OSM_AREA_TOO_LARGE");
      }
      if (areaShape !== "radius" && areaShape !== "square") fail(400, "INVALID_INPUT");
    }
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > MAX_OSM_RESULTS) {
      fail(400, "OSM_RESULT_LIMIT");
    }
  }

  const scanId = randomUUID();
  const now = new Date();
  await db.transaction(async (tx) => {
    await userLock(tx, uid);
    if (acquisitionStrategyId) {
      const [strategy] = await tx.select({ id: acquisitionStrategies.id })
        .from(acquisitionStrategies).where(and(
          eq(acquisitionStrategies.userId, uid),
          eq(acquisitionStrategies.id, acquisitionStrategyId),
        ));
      if (!strategy) fail(404, "INVALID_ACQUISITION_STRATEGY_REFERENCE");
    }
    const [recent] = await tx.select({ count: sql<number>`count(*)::int` })
      .from(businessScraperScans).where(and(
        eq(businessScraperScans.userId, uid),
        gte(businessScraperScans.createdAt, new Date(now.getTime() - WINDOW_MS)),
      ));
    if ((recent?.count ?? 0) >= scanLimitPerHour()) fail(429, "BUSINESS_SCRAPER_RATE_LIMIT");
    const [active] = await tx.select({ id: businessScraperScans.id })
      .from(businessScraperScans).where(and(
        eq(businessScraperScans.userId, uid),
        inArray(businessScraperScans.status, ["queued", "running", "stopping"]),
      )).limit(1);
    if (active) fail(409, "BUSINESS_SCRAPER_SCAN_ACTIVE");
    await tx.insert(businessScraperScans).values({
      userId: uid,
      id: scanId,
      sector: input.sector.trim(),
      niche: input.niche.trim(),
      location: input.location.trim(),
      acquisitionStrategyId,
      provider,
      areaShape: provider === "openstreetmap" ? areaShape : null,
      radiusMeters: provider === "openstreetmap" ? radiusMeters : null,
      maxResults,
      language,
      status: "queued",
      targetCount: searchProvider ? 1 : urls.length,
      createdAt: now,
    });
    await tx.insert(businessScraperTargets).values(searchProvider
      ? [{
        userId: uid,
        id: randomUUID(),
        scanId,
        sourceUrl: null,
        sourceProvider: searchProvider,
        status: "queued" as const,
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      }]
      : urls.map((sourceUrl) => ({
        userId: uid,
        id: randomUUID(),
        scanId,
        sourceUrl,
        sourceProvider: "authorized_url" as const,
        status: "queued" as const,
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      })));
    await tx.insert(businessScraperAudit).values({
      userId: uid,
      id: randomUUID(),
      scanId,
      action: "scan_created",
      details: {
        provider,
        targetCount: searchProvider ? 1 : urls.length,
        maxResults: searchProvider ? maxResults : urls.length,
        termsConfirmed: true,
      },
      createdAt: now,
    });
  });
  const [scan] = await db.select().from(businessScraperScans).where(and(
    eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scanId),
  ));
  if (!scan) fail(500, "BUSINESS_SCRAPER_CREATE_FAILED");
  startScan(uid, scanId);
  res.status(202).json(CreateBusinessScraperScanResponse.parse(await summary(uid, scan)));
});

router.get("/business-scraper/scans/:scanId", async (req, res): Promise<void> => {
  const params = GetBusinessScraperScanParams.parse(req.params);
  const uid = userId(req);
  const scan = await ownedScan(uid, params.scanId);
  res.json(await scanDetail(uid, scan));
});

router.post("/business-scraper/scans/:scanId/stop", async (req, res): Promise<void> => {
  const params = StopBusinessScraperScanParams.parse(req.params);
  const uid = userId(req);
  const scan = await ownedScan(uid, params.scanId);
  if (["completed", "partial", "failed", "stopped", "interrupted"].includes(scan.status)) {
    res.json(StopBusinessScraperScanResponse.parse(await summary(uid, scan)));
    return;
  }
  await db.update(businessScraperScans).set({ status: "stopping" }).where(and(
    eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scan.id),
  ));
  activeControllers.get(scan.id)?.abort();
  if (!activeControllers.has(scan.id)) {
    await db.update(businessScraperTargets).set({ status: "stopped", updatedAt: new Date() }).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scan.id),
      inArray(businessScraperTargets.status, ["queued", "running"]),
    ));
    await updateScanStatus(uid, scan.id, "stopped", new Date());
  }
  await audit(uid, "scan_stop_requested", scan.id);
  const updated = await ownedScan(uid, scan.id);
  res.json(StopBusinessScraperScanResponse.parse(await summary(uid, updated)));
});

router.post("/business-scraper/scans/:scanId/retry", async (req, res): Promise<void> => {
  const params = RetryBusinessScraperScanParams.parse(req.params);
  const uid = userId(req);
  const scan = await ownedScan(uid, params.scanId);
  if (activeControllers.has(scan.id)) fail(409, "BUSINESS_SCRAPER_SCAN_ACTIVE");
  const retryable = await db.select().from(businessScraperTargets).where(and(
    eq(businessScraperTargets.userId, uid),
    eq(businessScraperTargets.scanId, scan.id),
    eq(businessScraperTargets.status, "failed"),
    sql`${businessScraperTargets.attempts} < 2`,
  ));
  if (!retryable.length) fail(409, "BUSINESS_SCRAPER_NO_RETRYABLE_TARGETS");
  await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const [active] = await tx.select({ id: businessScraperScans.id })
      .from(businessScraperScans).where(and(
        eq(businessScraperScans.userId, uid),
        inArray(businessScraperScans.status, ["queued", "running", "stopping"]),
      )).limit(1);
    if (active) fail(409, "BUSINESS_SCRAPER_SCAN_ACTIVE");
    await tx.update(businessScraperTargets).set({
      status: "queued", errorCode: null, updatedAt: new Date(),
    }).where(and(
      eq(businessScraperTargets.userId, uid),
      eq(businessScraperTargets.scanId, scan.id),
      eq(businessScraperTargets.status, "failed"),
      sql`${businessScraperTargets.attempts} < 2`,
    ));
    await tx.update(businessScraperScans).set({
      status: "queued", completedAt: null,
    }).where(and(eq(businessScraperScans.userId, uid), eq(businessScraperScans.id, scan.id)));
    await tx.insert(businessScraperAudit).values({
      userId: uid, id: randomUUID(), scanId: scan.id,
      action: "scan_retry_requested",
      details: { targetCount: retryable.length },
      createdAt: new Date(),
    });
  });
  startScan(uid, scan.id);
  const updated = await ownedScan(uid, scan.id);
  res.status(202).json(RetryBusinessScraperScanResponse.parse(await summary(uid, updated)));
});

router.post("/business-scraper/candidates/:candidateId/analyze", async (req, res): Promise<void> => {
  const params = AnalyzeBusinessScraperCandidateParams.parse(req.params);
  const input = AnalyzeBusinessScraperCandidateBody.parse(req.body);
  const uid = userId(req);
  const [candidate] = await db.select().from(businessScraperCandidates).where(and(
    eq(businessScraperCandidates.userId, uid),
    eq(businessScraperCandidates.id, params.candidateId),
  ));
  if (!candidate) fail(404, "NOT_FOUND");
  if (candidate.analysis) {
    res.json(AnalyzeBusinessScraperCandidateResponse.parse(candidateResponse(candidate)));
    return;
  }
  if (!openAIProvider.configured()) fail(503, "OPENAI_NOT_CONFIGURED");
  const scan = await ownedScan(uid, candidate.scanId);
  const preferences = await settings(uid);
  const model = getAiModel(preferences.model ?? "") ?? getAiModel(DEFAULT_AGENT_CHAT_MODEL);
  if (!model) fail(503, "AI_PROVIDER_UNAVAILABLE");
  const observedInput = {
    businessName: candidate.businessName,
    sector: scan.sector,
    niche: scan.niche,
    targetLocation: scan.location,
    category: candidate.category,
    sourceProvider: candidate.sourceProvider,
    websiteListed: !!candidate.website,
    websiteContentFetched: candidate.sourceProvider === "authorized_url",
    pageTitle: candidate.siteSignals.pageTitle,
    pageDescription: candidate.siteSignals.metaDescription,
    hasH1: candidate.siteSignals.hasH1,
    hasViewport: candidate.siteSignals.hasViewport,
    hasContactLink: candidate.siteSignals.hasContactLink,
    language: candidate.siteSignals.language,
    hasEmail: !!candidate.email,
    hasPhone: !!candidate.phone,
    publicSocialLinks: candidate.socialUrls.length,
    publicRating: candidate.rating,
    publicReviewCount: candidate.reviewCount,
  };
  const lang = input.language;
  const prompt = lang === "es"
    ? "Analiza solo las señales públicas recibidas. Si sourceProvider es openstreetmap o google_places, se recibieron datos públicos del directorio y no se visitó el sitio: no evalúes contenido web ni presentes datos ausentes como problemas confirmados. No afirmes hechos no observados ni inventes métricas o resultados. Devuelve JSON con language='es', observations (máximo 3), opportunities (máximo 3), confidence (low/medium/high) y caveat. Redacta en español natural y breve; marca como hipótesis cualquier inferencia."
    : "Analizza solo i segnali pubblici ricevuti. Se sourceProvider è openstreetmap o google_places, sono stati ricevuti dati pubblici della directory e il sito non è stato visitato: non valutare i contenuti web e non presentare dati mancanti come problemi confermati. Non affermare fatti non osservati e non inventare metriche o risultati. Restituisci JSON con language='it', observations (massimo 3), opportunities (massimo 3), confidence (low/medium/high) e caveat. Scrivi in italiano naturale e conciso; marca come ipotesi ogni inferenza.";
  await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const [latest] = await tx.select({
      action: businessScraperAudit.action,
      createdAt: businessScraperAudit.createdAt,
    }).from(businessScraperAudit).where(and(
      eq(businessScraperAudit.userId, uid),
      eq(businessScraperAudit.candidateId, candidate.id),
    )).orderBy(desc(businessScraperAudit.createdAt)).limit(1);
    if (
      latest?.action === "candidate_analysis_requested" &&
      Date.now() - latest.createdAt.getTime() < 60_000
    ) fail(409, "BUSINESS_SCRAPER_ANALYSIS_ACTIVE");
    await tx.insert(businessScraperAudit).values({
      userId: uid,
      id: randomUUID(),
      scanId: candidate.scanId,
      candidateId: candidate.id,
      action: "candidate_analysis_requested",
      details: { language: lang },
      createdAt: new Date(),
    });
  });
  let result;
  try {
    result = await runMetered(uid, model.id, 384, [
      { role: "system", content: prompt },
      { role: "user", content: JSON.stringify(observedInput) },
    ], {
      provider: "openai",
      tokenParameter: model.tokenParameter,
      timeoutMs: 20_000,
      responseSchema: {
        type: "object",
        properties: {
          language: { type: "string", enum: [lang] },
          observations: { type: "array", maxItems: 3, items: { type: "string", maxLength: 500 } },
          opportunities: { type: "array", maxItems: 3, items: { type: "string", maxLength: 500 } },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          caveat: { type: "string", maxLength: 500 },
        },
        required: ["language", "observations", "opportunities", "confidence", "caveat"],
        additionalProperties: false,
      },
    });
  } catch (error) {
    await audit(uid, "candidate_analysis_failed", candidate.scanId, candidate.id, { errorCode: safeErrorCode(error) });
    fail(
      error && typeof error === "object" && "status" in error ? Number((error as { status: unknown }).status) : 502,
      safeErrorCode(error),
    );
  }
  let analysis: BusinessCandidateAnalysis;
  try {
    const parsed: unknown = JSON.parse(result.content);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail(502, "AI_OUTPUT_INVALID_JSON");
    const data = parsed as Record<string, unknown>;
    if (data.language !== lang) fail(502, "AI_OUTPUT_LANGUAGE_INVALID");
    const observations = Array.isArray(data.observations) ? data.observations : [];
    const opportunities = Array.isArray(data.opportunities) ? data.opportunities : [];
    const confidence = data.confidence;
    if (
      observations.length > 3 || opportunities.length > 3 ||
      !observations.every((item) => typeof item === "string" && item.length <= 500) ||
      !opportunities.every((item) => typeof item === "string" && item.length <= 500) ||
      !["low", "medium", "high"].includes(String(confidence)) ||
      typeof data.caveat !== "string" || data.caveat.length > 500
    ) fail(502, "AI_OUTPUT_INVALID_JSON");
    analysis = {
      observations: observations as string[],
      opportunities: opportunities as string[],
      confidence: confidence as BusinessCandidateAnalysis["confidence"],
      caveat: data.caveat as string,
    };
  } catch (error) {
    await audit(uid, "candidate_analysis_failed", candidate.scanId, candidate.id, { errorCode: safeErrorCode(error) });
    fail(
      error && typeof error === "object" && "status" in error ? Number((error as { status: unknown }).status) : 502,
      safeErrorCode(error),
    );
  }
  const [updated] = await db.update(businessScraperCandidates).set({ analysis }).where(and(
    eq(businessScraperCandidates.userId, uid),
    eq(businessScraperCandidates.id, candidate.id),
  )).returning();
  if (!updated) fail(404, "NOT_FOUND");
  await audit(uid, "candidate_analysis_completed", candidate.scanId, candidate.id, { language: lang, model: model.id });
  res.json(AnalyzeBusinessScraperCandidateResponse.parse(candidateResponse(updated)));
});

router.post("/business-scraper/candidates/:candidateId/import", async (req, res): Promise<void> => {
  const params = ImportBusinessScraperCandidateParams.parse(req.params);
  const input = ImportBusinessScraperCandidateBody.parse(req.body);
  const uid = userId(req);
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    await userLock(tx, uid);
    const [candidate] = await tx.select().from(businessScraperCandidates).where(and(
      eq(businessScraperCandidates.userId, uid),
      eq(businessScraperCandidates.id, params.candidateId),
    ));
    if (!candidate) fail(404, "NOT_FOUND");
    if (candidate.status === "imported" && candidate.importedLeadId) {
      const [existingLead] = await tx.select({
        id: leadInbox.id,
        status: leadInbox.status,
        opportunityId: leadInbox.opportunityId,
      }).from(leadInbox).where(and(
        eq(leadInbox.userId, uid),
        eq(leadInbox.id, candidate.importedLeadId),
      ));
      if (existingLead) {
        await linkScraperCandidateToLead(tx, uid, existingLead.id, candidate, existingLead.opportunityId);
        return { leadId: existingLead.id, duplicate: true, status: existingLead.status, candidate };
      }
    }
    const email = normalizeEmail(input.email);
    const phone = normalizePhone(input.phone);
    const emailKey = email;
    const phoneKey = phone;
    const companyName = input.companyName.trim();
    const fingerprint = businessFingerprint({
      website: candidate.website,
      phone,
      companyName,
      location: input.location ?? candidate.location,
    });
    const conditions = [
      emailKey ? eq(leadInbox.emailKey, emailKey) : undefined,
      phoneKey ? eq(leadInbox.phoneKey, phoneKey) : undefined,
      eq(leadInbox.businessDedupeKey, fingerprint),
    ].filter((condition): condition is NonNullable<typeof condition> => !!condition);
    const matches = await tx.select().from(leadInbox).where(and(
      eq(leadInbox.userId, uid),
      or(...conditions)!,
    ));
    const matchingIds = [...new Set(matches.map((row) => row.id))];
    if (matchingIds.length > 1) fail(409, "BUSINESS_SCRAPER_DUPLICATE_CONFLICT");
    if (matchingIds.length === 1) {
      const existingId = matchingIds[0]!;
      const existing = matches.find((row) => row.id === existingId)!;
      await tx.update(businessScraperCandidates).set({
        status: "imported",
        importedLeadId: existingId,
      }).where(and(
        eq(businessScraperCandidates.userId, uid),
        eq(businessScraperCandidates.id, candidate.id),
      ));
      await tx.insert(businessScraperAudit).values({
        userId: uid, id: randomUUID(), scanId: candidate.scanId, candidateId: candidate.id,
        action: "lead_import_duplicate",
        details: { duplicate: true },
        createdAt: now,
      });
      await linkScraperCandidateToLead(tx, uid, existingId, candidate, existing.opportunityId);
      return { leadId: existingId, duplicate: true, status: existing.status, candidate };
    }
    const leadId = randomUUID();
    const receivedAt = candidate.collectedAt;
    const originalMessage = publicMessage({
      businessName: input.companyName,
      sourceUrl: candidate.sourceUrl,
      website: candidate.website,
      category: candidate.category,
      location: input.location ?? candidate.location,
      rating: candidate.rating,
      reviewCount: candidate.reviewCount,
      collectedAt: candidate.collectedAt,
      notes: input.notes ?? null,
    });
    const [lead] = await tx.insert(leadInbox).values({
      userId: uid,
      id: leadId,
      source: "business_scraper",
      receivedAt,
      name: input.name.trim(),
      companyName,
      email: email ?? null,
      emailKey,
      phone: input.phone?.trim() || null,
      phoneKey,
      businessDedupeKey: fingerprint,
      sourceUrl: candidate.sourceUrl,
      collectedAt: candidate.collectedAt,
      sector: input.sector ?? null,
      location: input.location ?? candidate.location,
      leadScore: candidate.leadScore,
      originalMessage,
      lastSource: "business_scraper",
      lastMessage: originalMessage,
      lastMessageAt: receivedAt,
      status: "to_verify",
      createdAt: now,
      updatedAt: now,
    }).returning();
    if (!lead) fail(500, "BUSINESS_SCRAPER_IMPORT_FAILED");
    await tx.insert(leadInboxMessages).values({
      userId: uid,
      id: randomUUID(),
      leadId,
      source: "business_scraper",
      receivedAt,
      originalMessage,
      createdAt: now,
    });
    await tx.update(businessScraperCandidates).set({
      status: "imported",
      importedLeadId: leadId,
    }).where(and(
      eq(businessScraperCandidates.userId, uid),
      eq(businessScraperCandidates.id, candidate.id),
    ));
    await linkScraperCandidateToLead(tx, uid, leadId, candidate);
    await tx.insert(businessScraperAudit).values({
      userId: uid, id: randomUUID(), scanId: candidate.scanId, candidateId: candidate.id,
      action: "lead_imported",
      details: { leadId, status: "to_verify" },
      createdAt: now,
    });
    return { leadId, duplicate: false, status: "to_verify" as const, candidate };
  });
  res.status(result.duplicate ? 200 : 201).json(ImportBusinessScraperCandidateResponse.parse({
    leadId: result.leadId,
    duplicate: result.duplicate,
    status: result.status,
  }));
});

export async function recoverInterruptedBusinessScans() {
  logger.info(
    { event: "business_scan_recovery_query_started" },
    "Recovering interrupted business scans",
  );
  const now = new Date();
  const interrupted = await db.update(businessScraperScans).set({
    status: "interrupted", completedAt: now,
  }).where(inArray(businessScraperScans.status, ["queued", "running", "stopping"])).returning({
    userId: businessScraperScans.userId,
    id: businessScraperScans.id,
  });
  logger.info(
    { event: "business_scan_recovery_query_completed" },
    "Interrupted business scan recovery query completed",
  );
  for (const scan of interrupted) {
    await db.update(businessScraperTargets).set({
      status: "interrupted", updatedAt: now,
    }).where(and(
      eq(businessScraperTargets.userId, scan.userId),
      eq(businessScraperTargets.scanId, scan.id),
      inArray(businessScraperTargets.status, ["queued", "running"]),
    ));
    await audit(scan.userId, "scan_interrupted", scan.id);
  }
}

export default router;
