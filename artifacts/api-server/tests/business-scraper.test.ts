import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import {
  acquisitionStrategies,
  authSessions, authUsers, businessScraperAudit, businessScraperCandidates,
  businessScraperScans, businessScraperTargets, db, leadAcquisitionProvenance,
  leadInbox, leadInboxMessages, pool, workRecords,
} from "@workspace/db";
import {
  extractBusinessData, isPublicIpv4, normalizeAuthorizedUrl, robotsAllowsPath,
} from "../src/lib/businessScraper";
import { businessFingerprint } from "../src/routes/business-scraper";

function testBusinessFingerprint(input: {
  website: string | null;
  phone: string | null;
  companyName: string;
  location: string | null;
}) {
  return businessFingerprint(input);
}

async function createSession(userId: string) {
  const auth = await import("../src/lib/internalAuth");
  const token = auth.createOpaqueToken();
  const now = new Date();
  await db.insert(authSessions).values({
    id: randomUUID(),
    userId,
    tokenHash: auth.hashSessionToken(token),
    expiresAt: new Date(now.getTime() + 10 * 60_000),
    createdAt: now,
    lastSeenAt: now,
  });
  return `nextform_session=${token}`;
}

async function main() {
  if (process.env.NODE_ENV !== "test" || !process.env.DATABASE_URL?.includes("nextform_quick_actions_e2e_test")) {
    throw new Error("Business scraper tests require the disposable nextform_quick_actions_e2e_test database.");
  }
  process.env.SESSION_SECRET = "isolated-business-scraper-test-session-secret-32-bytes";
  process.env.BUSINESS_SCRAPER_SCANS_PER_HOUR = "3";
  const { default: app } = await import("../src/app");
  const ownerId = `scraper-${randomUUID()}`;
  const otherUserId = `scraper-${randomUUID()}`;
  const testUsers = [ownerId, otherUserId];
  let server: Server | undefined;

  try {
    await db.insert(authUsers).values([
      { id: ownerId, email: `${ownerId}@example.test`, passwordHash: "test-only-not-used" },
      { id: otherUserId, email: `${otherUserId}@example.test`, passwordHash: "test-only-not-used" },
    ]);
    const [ownerCookie, otherCookie] = await Promise.all([
      createSession(ownerId), createSession(otherUserId),
    ]);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const request = (path: string, cookie?: string, method = "GET", body?: unknown) => fetch(`${origin}/api${path}`, {
      method,
      headers: {
        origin,
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    assert.equal(normalizeAuthorizedUrl("https://Example.com/a?tracking=1#section").href, "https://example.com/a");
    for (const url of [
      "http://example.com",
      "https://127.0.0.1/business",
      "https://localhost/business",
      "https://instagram.com/account",
      "https://maps.google.com/place",
      "https://user:password@example.com",
    ]) assert.throws(() => normalizeAuthorizedUrl(url), /URL_NOT_ALLOWED|INVALID_URL/);
    assert.equal(isPublicIpv4("8.8.8.8"), true);
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.2.3", "192.168.1.1", "169.254.1.1"]) {
      assert.equal(isPublicIpv4(address), false);
    }

    const robots = "User-agent: *\nDisallow: /private\nAllow: /private/public\n";
    assert.equal(robotsAllowsPath(robots, "/private/hidden"), false);
    assert.equal(robotsAllowsPath(robots, "/private/public/info"), true);
    assert.equal(robotsAllowsPath(robots, "/about"), true);
    const html = `<!doctype html><html lang="it"><head><title>Studio Acme</title>
      <meta name="description" content="Consulenza per imprese"></head><body>
      <h1>Servizi per imprese</h1><a href="mailto:info@acme.example">Contatto</a>
      <a href="https://instagram.com/acme">Instagram</a>
      <script type="application/ld+json">{"@type":"LocalBusiness","name":"Studio Acme","telephone":"+39 0212345678","aggregateRating":{"ratingValue":4.8,"reviewCount":25}}</script>
      </body></html>`;
    const extracted = extractBusinessData(html, "https://acme.example/servizi", "Milano");
    assert.equal(extracted.businessName, "Studio Acme");
    assert.equal(extracted.email, "info@acme.example");
    assert.equal(extracted.location, "Milano");
    assert.equal(extracted.rating, "4.8");
    assert.equal(extracted.reviewCount, 25);
    assert.deepEqual(extracted.socialUrls, ["https://instagram.com/acme"]);
    assert.ok(extracted.scoreReasons.includes("public_email"));

    const fingerprint = testBusinessFingerprint({
      website: "https://Acme.example/servizi",
      phone: null,
      companyName: "Studio Acme",
      location: "Milano",
    });
    assert.equal(fingerprint, testBusinessFingerprint({
      website: "https://acme.example/altro",
      phone: null,
      companyName: "Different spelling",
      location: "Milano",
    }), "domain deduplication is stable across URL paths and name variations");

    assert.equal((await request("/business-scraper/quota")).status, 401, "scraper API remains authenticated");
    assert.equal((await request("/business-scraper/providers")).status, 401, "provider registry remains authenticated");
    assert.equal((await request("/integration-hub")).status, 401, "Integration Hub remains authenticated");
    const integrationHubResponse = await request("/integration-hub", ownerCookie);
    assert.equal(integrationHubResponse.status, 200);
    const integrationHub = await integrationHubResponse.json() as { providers: Array<{ id: string; status: string }> };
    assert.equal(integrationHub.providers.find((provider) => provider.id === "openstreetmap")?.status, "available");
    assert.equal(integrationHub.providers.find((provider) => provider.id === "google_places")?.status, "not_connected");
    const providerRegistryResponse = await request("/business-scraper/providers", ownerCookie);
    assert.equal(providerRegistryResponse.status, 200);
    const providerRegistry = await providerRegistryResponse.json() as {
      providers: Array<{ id: string; status: string }>;
      categories: Array<{ it: string; es: string }>;
    };
    assert.equal(providerRegistry.providers.find((provider) => provider.id === "openstreetmap")?.status, "available");
    assert.equal(providerRegistry.providers.find((provider) => provider.id === "google_places")?.status, "not_connected");
    assert.ok(providerRegistry.categories.some((category) => category.it && category.es), "search categories have Italian and Spanish labels");

    const unsupportedOsmCategory = await request("/business-scraper/scans", ownerCookie, "POST", {
      provider: "openstreetmap", sector: "misc", niche: "unknown category",
      location: "Madrid", areaShape: "radius", radiusMeters: 500, maxResults: 2,
      language: "it", termsConfirmed: true,
    });
    assert.equal(unsupportedOsmCategory.status, 400, "unsupported OSM category is rejected before any public request");
    assert.equal((await unsupportedOsmCategory.json() as { error: string }).error, "OSM_UNSUPPORTED_CATEGORY");

    const invalidUrl = await request("/business-scraper/scans", ownerCookie, "POST", {
      sector: "consulenza", niche: "studi", location: "Madrid",
      urls: ["http://example.test"], termsConfirmed: true,
    });
    assert.equal(invalidUrl.status, 400, "non-HTTPS URLs fail before any fetch");

    const now = new Date();
    await db.insert(businessScraperScans).values([1, 2, 3].map((index) => ({
      userId: ownerId,
      id: `quota-${index}-${randomUUID()}`,
      sector: "test",
      niche: "test",
      location: "test",
      status: "completed" as const,
      targetCount: 1,
      createdAt: new Date(now.getTime() - index * 60_000),
      completedAt: now,
    })));
    const limited = await request("/business-scraper/scans", ownerCookie, "POST", {
      sector: "consulenza", niche: "studi", location: "Madrid",
      urls: ["https://public-example.example"], termsConfirmed: true,
    });
    assert.equal(limited.status, 429, "hourly scan quota blocks before a network request");

    const scanId = randomUUID();
    const targetId = randomUUID();
    const candidateId = randomUUID();
    const strategyId = randomUUID();
    const collectedAt = new Date("2026-10-30T12:00:00.000Z");
    const sourceUrl = "https://acme.example/servizi";
    await db.insert(acquisitionStrategies).values({
      userId: ownerId,
      id: strategyId,
      title: "Isolated provenance strategy",
      currentStep: 2,
      status: "draft",
      data: {},
      createdAt: now,
      updatedAt: now,
    });
    const otherStrategyId = randomUUID();
    await db.insert(acquisitionStrategies).values({
      userId: otherUserId,
      id: otherStrategyId,
      title: "Other tenant strategy",
      currentStep: 1,
      status: "draft",
      data: {},
      createdAt: now,
      updatedAt: now,
    });
    const crossTenantStrategyScan = await request("/business-scraper/scans", ownerCookie, "POST", {
      sector: "consulenza", niche: "studi", location: "Milano",
      acquisitionStrategyId: otherStrategyId, urls: ["https://public-example.example"],
      termsConfirmed: true,
    });
    assert.equal(crossTenantStrategyScan.status, 404, "a scan cannot link a strategy owned by another account");
    assert.equal((await crossTenantStrategyScan.json() as { error: string }).error, "INVALID_ACQUISITION_STRATEGY_REFERENCE");
    await db.insert(businessScraperScans).values({
      userId: ownerId, id: scanId, sector: "consulenza", niche: "studi",
      location: "Milano", acquisitionStrategyId: strategyId, status: "completed", targetCount: 1,
      createdAt: now, completedAt: now,
    });
    await db.insert(businessScraperTargets).values({
      userId: ownerId, id: targetId, scanId, sourceUrl,
      status: "completed", attempts: 1, createdAt: now, updatedAt: now,
    });
    await db.insert(businessScraperCandidates).values({
      userId: ownerId, id: candidateId, scanId, targetId,
      businessName: "Studio Acme", category: "Consulenza",
      location: "Milano", sourceUrl, website: "https://acme.example",
      phone: null, email: null, socialUrls: [], rating: null, reviewCount: null,
      siteSignals: {
        pageTitle: "Studio Acme", metaDescription: null, hasH1: true,
        hasViewport: true, hasContactLink: false, language: "it", https: true,
      },
      leadScore: 40, scoreReasons: ["public_site"], analysis: null,
      status: "review", collectedAt,
    });

    const otherUserRead = await request(`/business-scraper/scans/${scanId}`, otherCookie);
    assert.equal(otherUserRead.status, 404, "scan data is isolated by authenticated user");
    const otherUserImport = await request(`/business-scraper/candidates/${candidateId}/import`, otherCookie, "POST", {
      name: "Studio Acme", companyName: "Studio Acme",
    });
    assert.equal(otherUserImport.status, 404, "another user cannot import this candidate");

    const importBody = {
      name: "Studio Acme", companyName: "Studio Acme",
      email: null, phone: null, location: "Milano", sector: "Consulenza",
      notes: "Da verificare manualmente",
    };
    const imports = await Promise.all([
      request(`/business-scraper/candidates/${candidateId}/import`, ownerCookie, "POST", importBody),
      request(`/business-scraper/candidates/${candidateId}/import`, ownerCookie, "POST", importBody),
    ]);
    assert.deepEqual(imports.map((response) => response.status).sort(), [200, 201], "concurrent imports create once and return the existing lead on retry");
    const results = await Promise.all(imports.map((response) => response.json())) as Array<{ leadId: string; duplicate: boolean; status: string }>;
    assert.equal(results[0]!.leadId, results[1]!.leadId);
    assert.equal(results.filter((result) => result.duplicate).length, 1);
    assert.ok(results.every((result) => result.status === "to_verify"));

    const imported = await db.select().from(leadInbox).where(and(
      eq(leadInbox.userId, ownerId),
      eq(leadInbox.id, results[0]!.leadId),
    ));
    assert.equal(imported.length, 1);
    assert.equal(imported[0]!.source, "business_scraper");
    assert.equal(imported[0]!.sourceUrl, sourceUrl);
    assert.equal(imported[0]!.collectedAt?.toISOString(), collectedAt.toISOString());
    assert.equal(imported[0]!.status, "to_verify");
    assert.match(imported[0]!.originalMessage, /Da verificare manualmente/);
    const scanDetailResponse = await request(`/business-scraper/scans/${scanId}`, ownerCookie);
    assert.equal(scanDetailResponse.status, 200);
    assert.equal((await scanDetailResponse.json() as { scan: { acquisitionStrategyId: string | null } }).scan.acquisitionStrategyId, strategyId);
    assert.equal((await db.select().from(leadInboxMessages).where(and(
      eq(leadInboxMessages.userId, ownerId),
      eq(leadInboxMessages.leadId, results[0]!.leadId),
    ))).length, 1);
    const provenanceAfterImport = await db.select().from(leadAcquisitionProvenance).where(and(
      eq(leadAcquisitionProvenance.userId, ownerId),
      eq(leadAcquisitionProvenance.leadId, imported[0]!.id),
    ));
    assert.equal(provenanceAfterImport.length, 1);
    assert.equal(provenanceAfterImport[0]!.scanId, scanId);
    assert.equal(provenanceAfterImport[0]!.candidateId, candidateId);
    assert.equal(provenanceAfterImport[0]!.strategyId, strategyId);
    assert.equal(provenanceAfterImport[0]!.opportunityId, null);
    const detailResponse = await request(`/lead-inbox/${imported[0]!.id}`, ownerCookie);
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json() as { id: string; status: string; acquisitionProvenance: Array<{ scanId: string; candidateId: string; strategyId: string | null; opportunityId: string | null }> };
    assert.equal(detail.id, imported[0]!.id);
    assert.equal(detail.status, "to_verify");
    assert.deepEqual(detail.acquisitionProvenance, [{
      scanId, candidateId, strategyId, opportunityId: null,
    }]);
    assert.equal((await request(`/lead-inbox/${imported[0]!.id}`, otherCookie)).status, 404, "direct lead lookup remains user-scoped");
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, ownerId))).length, 0, "import does not create opportunities automatically");

    const opportunityLink = await request(`/lead-inbox/${imported[0]!.id}/opportunity`, ownerCookie, "POST", {
      companyName: "Studio Acme",
      contactName: "Studio Acme",
      need: "Review the public profile and confirm fit",
      nextAction: "Contact after manual review",
      nextActionDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      probability: 25,
    });
    assert.equal(opportunityLink.status, 201, "the explicit authenticated action links an opportunity");
    const linkedResult = await opportunityLink.json() as { opportunity: { id: string } };
    const linkedProvenance = await db.select().from(leadAcquisitionProvenance).where(and(
      eq(leadAcquisitionProvenance.userId, ownerId),
      eq(leadAcquisitionProvenance.leadId, imported[0]!.id),
    ));
    assert.equal(linkedProvenance[0]!.opportunityId, linkedResult.opportunity.id);
    const opportunityProvenanceResponse = await request(
      `/opportunities/${linkedResult.opportunity.id}/acquisition-provenance`,
      ownerCookie,
    );
    assert.equal(opportunityProvenanceResponse.status, 200, "linked opportunity exposes user-owned acquisition lineage");
    const opportunityProvenance = await opportunityProvenanceResponse.json() as {
      items: Array<{
        leadId: string; strategyId: string | null; strategyTitle: string | null; scanId: string;
        scanProvider: string; scanSector: string; scanNiche: string; scanLocation: string;
        candidateId: string; candidateName: string; candidateSourceProvider: string;
        sourceUrl: string | null; collectedAt: string;
      }>;
    };
    assert.equal(opportunityProvenance.items.length, 1);
    assert.deepEqual(opportunityProvenance.items[0], {
      leadId: imported[0]!.id,
      leadName: imported[0]!.name,
      companyName: imported[0]!.companyName,
      strategyId,
      strategyTitle: "Isolated provenance strategy",
      scanId,
      scanProvider: "authorized_urls",
      scanSector: "consulenza",
      scanNiche: "studi",
      scanLocation: "Milano",
      scanCreatedAt: now.toISOString(),
      candidateId,
      candidateName: "Studio Acme",
      candidateSourceProvider: "authorized_url",
      sourceUrl,
      collectedAt: collectedAt.toISOString(),
    });
    assert.equal((await request(
      `/opportunities/${linkedResult.opportunity.id}/acquisition-provenance`,
      otherCookie,
    )).status, 404, "opportunity provenance is isolated by user");

    const manualOpportunityResponse = await request("/records", ownerCookie, "POST", {
      kind: "opportunity",
      title: "Manual opportunity without provenance",
      source: "manual",
      status: "new",
      nextAction: "Review manually",
      nextActionDate: new Date().toISOString().slice(0, 10),
    });
    assert.equal(manualOpportunityResponse.status, 201);
    const manualOpportunity = await manualOpportunityResponse.json() as { id: string };
    const manualProvenanceResponse = await request(
      `/opportunities/${manualOpportunity.id}/acquisition-provenance`,
      ownerCookie,
    );
    assert.equal(manualProvenanceResponse.status, 200, "manual opportunity returns a valid empty provenance list");
    assert.deepEqual((await manualProvenanceResponse.json() as { items: unknown[] }).items, []);

    const secondCandidateId = randomUUID();
    const secondTargetId = randomUUID();
    const secondScanId = randomUUID();
    await db.insert(businessScraperScans).values({
      userId: ownerId, id: secondScanId, sector: "consulenza", niche: "studi",
      location: "Milano", status: "completed", targetCount: 1,
      createdAt: now, completedAt: now,
    });
    await db.insert(businessScraperTargets).values({
      userId: ownerId, id: secondTargetId, scanId: secondScanId,
      sourceUrl: "https://acme.example/contatti", status: "completed",
      attempts: 1, createdAt: now, updatedAt: now,
    });
    await db.insert(businessScraperCandidates).values({
      userId: ownerId, id: secondCandidateId, scanId: secondScanId, targetId: secondTargetId,
      businessName: "Acme Srl", category: "Consulenza", location: "Milano",
      sourceUrl: "https://acme.example/contatti", website: "https://acme.example",
      phone: null, email: null, socialUrls: [], rating: null, reviewCount: null,
      siteSignals: {
        pageTitle: "Acme Srl", metaDescription: null, hasH1: false,
        hasViewport: true, hasContactLink: false, language: "it", https: true,
      },
      leadScore: 20, scoreReasons: ["public_site"], analysis: null,
      status: "review", collectedAt,
    });
    const duplicateByDomain = await request(`/business-scraper/candidates/${secondCandidateId}/import`, ownerCookie, "POST", {
      ...importBody, name: "Acme Srl", companyName: "Acme Srl",
    });
    assert.equal(duplicateByDomain.status, 200, "a second URL on the same domain is deduplicated");
    const duplicateResult = await duplicateByDomain.json() as { leadId: string; duplicate: boolean };
    assert.equal(duplicateResult.leadId, results[0]!.leadId);
    assert.equal(duplicateResult.duplicate, true);
    const lineageRows = await db.select().from(leadAcquisitionProvenance).where(and(
      eq(leadAcquisitionProvenance.userId, ownerId),
      eq(leadAcquisitionProvenance.leadId, duplicateResult.leadId),
    ));
    assert.equal(lineageRows.length, 2, "each deduplicated candidate retains its scan/candidate provenance");
    assert.ok(lineageRows.every((row) => row.opportunityId === linkedResult.opportunity.id), "linked opportunity is preserved for new deduplicated provenance");

    const legacyLeadId = randomUUID();
    const legacyScanId = randomUUID();
    const legacyTargetId = randomUUID();
    const legacyCandidateId = randomUUID();
    await db.insert(businessScraperScans).values({
      userId: ownerId, id: legacyScanId, sector: "test", niche: "legacy",
      location: "Roma", status: "completed", targetCount: 1, createdAt: now,
    });
    await db.insert(businessScraperTargets).values({
      userId: ownerId, id: legacyTargetId, scanId: legacyScanId,
      sourceUrl: "https://legacy.example", status: "completed", attempts: 1,
      createdAt: now, updatedAt: now,
    });
    await db.insert(leadInbox).values({
      userId: ownerId, id: legacyLeadId, source: "business_scraper",
      receivedAt: collectedAt, name: "Legacy studio", companyName: "Legacy studio",
      sourceUrl: "https://legacy.example", collectedAt, sector: "test", location: "Roma",
      leadScore: 12, originalMessage: "Legacy imported record", lastSource: "business_scraper",
      lastMessage: "Legacy imported record", lastMessageAt: collectedAt, status: "to_verify",
      createdAt: now, updatedAt: now,
    });
    await db.insert(businessScraperCandidates).values({
      userId: ownerId, id: legacyCandidateId, scanId: legacyScanId, targetId: legacyTargetId,
      businessName: "Legacy studio", location: "Roma", sourceUrl: "https://legacy.example",
      website: "https://legacy.example", socialUrls: [], siteSignals: {
        pageTitle: null, metaDescription: null, hasH1: false, hasViewport: false,
        hasContactLink: false, language: null, https: true,
      }, leadScore: 12, scoreReasons: [], analysis: null, status: "imported",
      importedLeadId: legacyLeadId, collectedAt,
    });
    const legacyBefore = await request(`/lead-inbox/${legacyLeadId}`, ownerCookie);
    const legacyBeforeBody = await legacyBefore.json() as { acquisitionProvenance?: unknown[]; error?: string };
    assert.equal(legacyBefore.status, 200, `legacy lead detail remains readable (${legacyBeforeBody.error ?? "unexpected response"})`);
    assert.deepEqual(legacyBeforeBody.acquisitionProvenance ?? [], [], "legacy leads remain readable with absent provenance");
    const legacyReimport = await request(`/business-scraper/candidates/${legacyCandidateId}/import`, ownerCookie, "POST", {
      name: "Legacy studio", companyName: "Legacy studio",
    });
    assert.equal(legacyReimport.status, 200);
    assert.equal((await legacyReimport.json() as { leadId: string }).leadId, legacyLeadId);
    const legacyAfter = await request(`/lead-inbox/${legacyLeadId}`, ownerCookie);
    const legacyAfterBody = await legacyAfter.json() as { acquisitionProvenance: Array<{ scanId: string; candidateId: string; strategyId: string | null }> };
    assert.deepEqual(legacyAfterBody.acquisitionProvenance, [{
      scanId: legacyScanId, candidateId: legacyCandidateId, strategyId: null, opportunityId: null,
    }], "re-import backfills lineage for old candidate/lead data without strategy linkage");

    const auditRows = await db.select().from(businessScraperAudit).where(eq(businessScraperAudit.userId, ownerId));
    assert.ok(auditRows.some((row) => row.action === "lead_imported"));
    assert.ok(auditRows.some((row) => row.action === "lead_import_duplicate"));
    console.info("PASS: authorized URL and OSM validation, provider registry, SSRF/robots rules, extraction, scoring, deduplication, quota, import confirmation path, audit, authentication, and user isolation.");
  } finally {
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await db.transaction(async (tx) => {
      await tx.delete(leadInboxMessages).where(inArray(leadInboxMessages.userId, testUsers));
      await tx.delete(leadAcquisitionProvenance).where(inArray(leadAcquisitionProvenance.userId, testUsers));
      await tx.delete(leadInbox).where(inArray(leadInbox.userId, testUsers));
      await tx.delete(businessScraperCandidates).where(inArray(businessScraperCandidates.userId, testUsers));
      await tx.delete(businessScraperTargets).where(inArray(businessScraperTargets.userId, testUsers));
      await tx.delete(businessScraperAudit).where(inArray(businessScraperAudit.userId, testUsers));
      await tx.delete(businessScraperScans).where(inArray(businessScraperScans.userId, testUsers));
      await tx.delete(acquisitionStrategies).where(inArray(acquisitionStrategies.userId, testUsers));
      await tx.delete(workRecords).where(inArray(workRecords.userId, testUsers));
      await tx.delete(authSessions).where(inArray(authSessions.userId, testUsers));
      await tx.delete(authUsers).where(inArray(authUsers.id, testUsers));
    });
    await pool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
