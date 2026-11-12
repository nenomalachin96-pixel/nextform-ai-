import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  domainEvents,
  leadInbox,
  leadInboxMessages,
  pool,
  websiteLeadSources,
  websiteLeadSubmissionReceipts,
  workRecords,
} from "@workspace/db";
import { createWebsiteLeadSignature, decryptIntegrationValue, verifyWebsiteLeadSignature } from "../src/lib/integrationSecurity";
import { websiteLeadSourcesRouter, websiteLeadsRouter } from "../src/routes/website-leads";

function response() {
  const state: { status: number; body?: unknown; headers: Record<string, string>; warnings: unknown[] } = {
    status: 200,
    headers: {},
    warnings: [],
  };
  const res = {
    status(code: number) { state.status = code; return res; },
    json(body: unknown) { state.body = body; return res; },
    setHeader(name: string, value: string) { state.headers[name.toLowerCase()] = value; return res; },
    end() { return res; },
  };
  return { state, res };
}

async function invokeAdmin(
  method: "get" | "post" | "patch" | "delete",
  path: string,
  uid: string,
  body: Record<string, unknown> = {},
  params: Record<string, string> = {},
) {
  const layer = websiteLeadSourcesRouter.stack.find((entry: any) =>
    entry.route?.path === path && entry.route?.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} handler exists`);
  const { state, res } = response();
  await layer.route.stack[0].handle({
    authUserId: uid,
    body,
    params,
    query: {},
    get: () => undefined,
    log: { warn(context: unknown) { state.warnings.push(context); }, info() {}, error() {} },
  }, res, () => {});
  return state;
}

async function invokePublic(
  method: "post" | "options",
  sourceId: string,
  input: Record<string, unknown>,
  origin: string,
  signingSecret: string,
  nonce = randomUUID(),
  timestamp = String(Math.floor(Date.now() / 1000)),
  signatureOverride?: string,
) {
  const path = "/v1/website-leads/:sourceId";
  const layer = websiteLeadsRouter.stack.find((entry: any) =>
    entry.route?.path === path && entry.route?.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} handler exists`);
  const { state, res } = response();
  const rawBody = Buffer.from(JSON.stringify(input));
  const headers: Record<string, string> = {
    origin,
    "content-type": "application/json",
    "x-nextform-timestamp": timestamp,
    "x-nextform-nonce": nonce,
    "x-nextform-signature": signatureOverride ?? createWebsiteLeadSignature(rawBody, timestamp, nonce, signingSecret),
  };
  assert.equal(
    verifyWebsiteLeadSignature(rawBody, timestamp, nonce, headers["x-nextform-signature"], signingSecret),
    signatureOverride === undefined,
    "the submitted signature must match the raw body, timestamp, and nonce",
  );
  await layer.route.stack[0].handle({
    params: { sourceId },
    body: input,
    rawBody,
    is: (type: string) => type === "application/json",
    get: (name: string) => headers[name.toLowerCase()],
    log: { warn(context: unknown) { state.warnings.push(context); }, info() {}, error() {} },
  }, res, () => {});
  return state;
}

async function main() {
  const ownerA = `website-lead-test:${randomUUID()}`;
  const ownerB = `website-lead-test:${randomUUID()}`;
  const previousSessionSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "website-lead-test-session-secret-with-enough-entropy";
  try {
    const sourceCreated = await invokeAdmin("post", "/developer/website-lead-sources", ownerA, {
      name: "Contatto sito",
      origin: "https://agency.example.invalid",
      privacyNotice: "Informativa test: useremo questi dati per rispondere alla richiesta.",
      privacyNoticeVersion: "privacy-2026-01",
    });
    assert.equal(sourceCreated.status, 201);
    const created = sourceCreated.body as {
      source: { id: string; enabled: boolean; privacyNoticeVersion: string; revokedAt: null };
      signingSecret: string;
    };
    const { source, signingSecret } = created;
    assert.equal(source.enabled, false, "new site sources start disabled");
    assert.equal(source.privacyNoticeVersion, "privacy-2026-01");
    assert.ok(signingSecret.startsWith("nfwf_live_"));

    const invalidOrigin = await invokeAdmin("post", "/developer/website-lead-sources", ownerA, {
      name: "Invalid origin",
      origin: "http://agency.example.invalid",
      privacyNotice: "Test notice",
      privacyNoticeVersion: "1",
    });
    assert.equal(invalidOrigin.status, 400, "only an exact HTTPS origin can be configured");

    const blockedWhileDisabled = await invokePublic(
      "post",
      source.id,
      { name: "Test", email: "person@example.invalid", message: "Hello", consent: true, privacyNoticeVersion: "privacy-2026-01" },
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(blockedWhileDisabled.status, 401, "inactive source refuses requests");

    const missingPrerequisites = await invokeAdmin(
      "patch",
      "/developer/website-lead-sources/:sourceId/activation",
      ownerA,
      { enabled: true, domainVerified: false, privacyReviewed: true, signingSecretInstalled: true },
      { sourceId: source.id },
    );
    assert.equal(missingPrerequisites.status, 400, "activation requires domain, privacy, and secret acknowledgments");
    const active = await invokeAdmin(
      "patch",
      "/developer/website-lead-sources/:sourceId/activation",
      ownerA,
      { enabled: true, domainVerified: true, privacyReviewed: true, signingSecretInstalled: true },
      { sourceId: source.id },
    );
    assert.equal((active.body as { enabled: boolean }).enabled, true);
    const [storedSource] = await db.select().from(websiteLeadSources).where(and(
      eq(websiteLeadSources.userId, ownerA),
      eq(websiteLeadSources.id, source.id),
    ));
    assert.equal(storedSource?.origin, "https://agency.example.invalid");
    assert.equal(storedSource?.enabled, true);
    assert.equal(decryptIntegrationValue(
      storedSource?.signingSecretCiphertext ?? null,
      storedSource?.signingSecretIv ?? null,
      storedSource?.signingSecretTag ?? null,
      `website-lead-source:${source.id}`,
    ), signingSecret);

    const listA = await invokeAdmin("get", "/developer/website-lead-sources", ownerA);
    assert.equal((listA.body as Array<{ id: string }>).length, 1);
    assert.equal(
      JSON.stringify(listA.body).includes(signingSecret),
      false,
      "source lists never disclose the one-time secret",
    );

    const baseInput = {
      name: "Ada",
      companyName: "Example Studio",
      email: "ada@example.invalid",
      message: "Vorrei informazioni sul servizio.",
      consent: true,
      privacyNoticeVersion: "privacy-2026-01",
    };
    const wrongOrigin = await invokePublic("post", source.id, baseInput, "https://other.example.invalid", signingSecret);
    assert.equal(wrongOrigin.status, 401);
    assert.deepEqual(wrongOrigin.body, { error: "REQUEST_REJECTED" });

    const badSignature = await invokePublic("post", source.id, baseInput, "https://agency.example.invalid", "wrong-secret");
    assert.equal(badSignature.status, 401);
    assert.deepEqual(badSignature.body, { error: "REQUEST_REJECTED" }, "public failures do not reveal internal details");
    const tamperedNonce = randomUUID();
    const tamperedTimestamp = String(Math.floor(Date.now() / 1000));
    const originalSignedBody = Buffer.from(JSON.stringify(baseInput));
    const tamperedSignature = createWebsiteLeadSignature(originalSignedBody, tamperedTimestamp, tamperedNonce, signingSecret);
    const tamperedBody = await invokePublic(
      "post",
      source.id,
      { ...baseInput, name: "Changed after signing" },
      "https://agency.example.invalid",
      signingSecret,
      tamperedNonce,
      tamperedTimestamp,
      tamperedSignature,
    );
    assert.equal(tamperedBody.status, 401, "the signature is bound to the exact raw payload");

    const stale = await invokePublic(
      "post",
      source.id,
      baseInput,
      "https://agency.example.invalid",
      signingSecret,
      randomUUID(),
      String(Math.floor(Date.now() / 1000) - 360),
    );
    assert.equal(stale.status, 401, "timestamps outside five minutes are rejected");

    const wrongNoticeVersion = await invokePublic(
      "post",
      source.id,
      { ...baseInput, privacyNoticeVersion: "old-version" },
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(wrongNoticeVersion.status, 400, `the submitted notice must match the configured version; warnings=${JSON.stringify(wrongNoticeVersion.warnings)}`);
    const noConsent = await invokePublic(
      "post",
      source.id,
      { ...baseInput, consent: false },
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(noConsent.status, 400, "explicit consent is required");
    const malformedEmail = await invokePublic(
      "post",
      source.id,
      { ...baseInput, email: "not-an-email" },
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(malformedEmail.status, 400, "invalid fields are rejected");
    const noContact = await invokePublic(
      "post",
      source.id,
      { ...baseInput, email: "", phone: undefined },
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(noContact.status, 400, "a contact method is required");

    const preflight = await invokePublic("options", source.id, {}, "https://agency.example.invalid", signingSecret);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], "https://agency.example.invalid");

    const acceptedNonce = randomUUID();
    const accepted = await invokePublic(
      "post",
      source.id,
      baseInput,
      "https://agency.example.invalid",
      signingSecret,
      acceptedNonce,
    );
    assert.equal(accepted.status, 202);
    assert.deepEqual(accepted.body, { accepted: true });
    const replay = await invokePublic(
      "post",
      source.id,
      baseInput,
      "https://agency.example.invalid",
      signingSecret,
      acceptedNonce,
    );
    assert.equal(replay.status, 409, "a signed nonce cannot be replayed");
    assert.deepEqual(replay.body, { error: "REQUEST_REJECTED" });

    const duplicate = await invokePublic("post", source.id, {
      ...baseInput,
      name: "Ada Again",
      message: "Ho un'altra domanda.",
    }, "https://agency.example.invalid", signingSecret);
    assert.equal(duplicate.status, 202, "repeated contact details are deduplicated into the Inbox thread");
    const ownerLeads = await db.select().from(leadInbox).where(eq(leadInbox.userId, ownerA));
    assert.equal(ownerLeads.length, 1);
    assert.equal(ownerLeads[0]?.source, "website");
    assert.equal(ownerLeads[0]?.status, "new");
    const messages = await db.select().from(leadInboxMessages).where(and(
      eq(leadInboxMessages.userId, ownerA),
      eq(leadInboxMessages.leadId, ownerLeads[0]!.id),
    ));
    assert.equal(messages.length, 2);
    const receipts = await db.select().from(websiteLeadSubmissionReceipts).where(eq(websiteLeadSubmissionReceipts.userId, ownerA));
    assert.equal(receipts.length, 2);
    assert.ok(receipts.every((receipt) => receipt.privacyNoticeVersion === "privacy-2026-01" && receipt.consentedAt));
    assert.equal(receipts[0]?.nonceHash, createHash("sha256").update(acceptedNonce).digest("hex"));
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, ownerA))).length, 0,
      "site submissions do not create CRM records");
    assert.equal((await db.select().from(domainEvents).where(eq(domainEvents.userId, ownerA))).length, 0,
      "site submissions do not trigger lead-created automations");

    const spam = await invokePublic("post", source.id, {
      ...baseInput,
      email: "spam@example.invalid",
      website: "filled honeypot",
    }, "https://agency.example.invalid", signingSecret);
    assert.equal(spam.status, 202, "spam gets the same public success response");
    assert.equal((await db.select().from(leadInbox).where(eq(leadInbox.userId, ownerA))).length, 1);
    const spamReceipt = await db.select().from(websiteLeadSubmissionReceipts).where(and(
      eq(websiteLeadSubmissionReceipts.userId, ownerA),
      eq(websiteLeadSubmissionReceipts.spam, true),
    ));
    assert.equal(spamReceipt.length, 1);

    for (let index = 0; index < 6; index += 1) {
      const limited = await invokePublic("post", source.id, {
        ...baseInput,
        website: "spam trap",
      }, "https://agency.example.invalid", signingSecret);
      assert.equal(limited.status, 202);
    }
    const rateLimited = await invokePublic("post", source.id, {
      ...baseInput,
      website: "spam trap",
    }, "https://agency.example.invalid", signingSecret);
    assert.equal(rateLimited.status, 429, "source is limited to ten signed requests per minute");

    const sourceForB = await invokeAdmin("post", "/developer/website-lead-sources", ownerB, {
      name: "Other workspace form",
      origin: "https://agency.example.invalid",
      privacyNotice: "Other workspace notice",
      privacyNoticeVersion: "other-1",
    });
    const other = sourceForB.body as { source: { id: string }; signingSecret: string };
    const ownerBList = await invokeAdmin("get", "/developer/website-lead-sources", ownerB);
    assert.equal((ownerBList.body as Array<{ id: string }>).length, 1, "source listing is tenant scoped");
    const crossOwnerRevocation = await invokeAdmin(
      "delete",
      "/developer/website-lead-sources/:sourceId",
      ownerB,
      {},
      { sourceId: source.id },
    );
    assert.equal(crossOwnerRevocation.status, 404, "another tenant cannot revoke this source");
    await invokeAdmin(
      "patch",
      "/developer/website-lead-sources/:sourceId/activation",
      ownerB,
      { enabled: true, domainVerified: true, privacyReviewed: true, signingSecretInstalled: true },
      { sourceId: other.source.id },
    );
    const sameContactDifferentOwner = await invokePublic(
      "post",
      other.source.id,
      { ...baseInput, privacyNoticeVersion: "other-1" },
      "https://agency.example.invalid",
      other.signingSecret,
    );
    assert.equal(sameContactDifferentOwner.status, 202);
    const ownerBLeads = await db.select().from(leadInbox).where(eq(leadInbox.userId, ownerB));
    assert.equal(ownerBLeads.length, 1, "same contact in a different account stays a separate Inbox preview");
    assert.equal(ownerBLeads[0]?.email, "ada@example.invalid");
    assert.equal((await db.select().from(workRecords).where(eq(workRecords.userId, ownerB))).length, 0);

    const revoked = await invokeAdmin(
      "delete",
      "/developer/website-lead-sources/:sourceId",
      ownerA,
      {},
      { sourceId: source.id },
    );
    assert.ok((revoked.body as { revokedAt: string | null }).revokedAt);
    const afterRevocation = await invokePublic(
      "post",
      source.id,
      baseInput,
      "https://agency.example.invalid",
      signingSecret,
    );
    assert.equal(afterRevocation.status, 401, "revoked source credentials stop working immediately");
  } finally {
    await db.delete(websiteLeadSubmissionReceipts).where(inArray(websiteLeadSubmissionReceipts.userId, [ownerA, ownerB]));
    await db.delete(leadInboxMessages).where(inArray(leadInboxMessages.userId, [ownerA, ownerB]));
    await db.delete(leadInbox).where(inArray(leadInbox.userId, [ownerA, ownerB]));
    await db.delete(websiteLeadSources).where(inArray(websiteLeadSources.userId, [ownerA, ownerB]));
    await pool.end();
    if (previousSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSessionSecret;
  }
  console.log("Website lead intake signatures, consent, replay, spam, deduplication, rate limits, tenant isolation, and revocation passed.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
