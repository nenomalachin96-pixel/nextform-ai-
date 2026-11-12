import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, or } from "drizzle-orm";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  CreateWebsiteLeadSourceBody,
  CreateWebsiteLeadSourceResponse,
  ReceiveWebsiteLeadBody,
  ReceiveWebsiteLeadResponse,
  ListWebsiteLeadSourcesResponse,
  RevokeWebsiteLeadSourceParams,
  UpdateWebsiteLeadSourceActivationBody,
  UpdateWebsiteLeadSourceActivationResponse,
  UpdateWebsiteLeadSourceActivationParams,
} from "@workspace/api-zod";
import {
  db,
  leadInbox,
  leadInboxMessages,
  websiteLeadSources,
  websiteLeadSubmissionReceipts,
} from "@workspace/db";
import { privateAccess, userId } from "../middlewares/privateAccess";
import { decryptIntegrationValue, encryptIntegrationValue, verifyWebsiteLeadSignature } from "../lib/integrationSecurity";
import { userLock } from "../lib/workspace";

const admin: IRouter = Router();
admin.use(privateAccess);
const external: IRouter = Router();
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 10;
const CLOCK_SKEW_MS = 5 * 60_000;

function sourceResponse(row: typeof websiteLeadSources.$inferSelect) {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    privacyNotice: row.privacyNotice,
    privacyNoticeVersion: row.privacyNoticeVersion,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    domainVerifiedAt: row.domainVerifiedAt?.toISOString() ?? null,
    privacyReviewedAt: row.privacyReviewedAt?.toISOString() ?? null,
    signingSecretInstalledAt: row.signingSecretInstalledAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function publicFailure(res: Response, status = 400, req?: Request, reason = "INVALID_REQUEST"): void {
  req?.log.warn({ code: "WEBSITE_LEAD_REQUEST_REJECTED", reason }, "Website lead request rejected");
  res.status(status).json({ error: "REQUEST_REJECTED" });
}

admin.get("/developer/website-lead-sources", async (req, res): Promise<void> => {
  const rows = await db.select().from(websiteLeadSources)
    .where(eq(websiteLeadSources.userId, userId(req)))
    .orderBy(websiteLeadSources.createdAt);
  res.json(ListWebsiteLeadSourcesResponse.parse(rows.map(sourceResponse)));
});

admin.post("/developer/website-lead-sources", async (req, res): Promise<void> => {
  const input = CreateWebsiteLeadSourceBody.parse(req.body);
  const origin = normalizeOrigin(input.origin);
  if (!origin || !input.name.trim() || !input.privacyNotice.trim() || !input.privacyNoticeVersion.trim()) {
    res.status(400).json({ error: "INVALID_WEBSITE_LEAD_SOURCE" });
    return;
  }
  const id = randomUUID();
  const signingSecret = `nfwf_live_${randomBytes(32).toString("base64url")}`;
  const encrypted = encryptIntegrationValue(signingSecret, `website-lead-source:${id}`);
  const now = new Date();
  try {
    const [row] = await db.insert(websiteLeadSources).values({
      userId: userId(req),
      id,
      name: input.name.trim(),
      origin,
      privacyNotice: input.privacyNotice.trim(),
      privacyNoticeVersion: input.privacyNoticeVersion.trim(),
      enabled: false,
      signingSecretCiphertext: encrypted.ciphertext,
      signingSecretIv: encrypted.iv,
      signingSecretTag: encrypted.tag,
      createdAt: now,
      updatedAt: now,
    }).returning();
    res.status(201).json(CreateWebsiteLeadSourceResponse.parse({
      source: sourceResponse(row!),
      signingSecret,
    }));
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: "WEBSITE_LEAD_SOURCE_EXISTS" });
      return;
    }
    throw error;
  }
});

admin.patch("/developer/website-lead-sources/:sourceId/activation", async (req, res): Promise<void> => {
  const { sourceId } = UpdateWebsiteLeadSourceActivationParams.parse(req.params);
  const input = UpdateWebsiteLeadSourceActivationBody.parse(req.body);
  const uid = userId(req);
  const [source] = await db.select().from(websiteLeadSources).where(and(
    eq(websiteLeadSources.userId, uid),
    eq(websiteLeadSources.id, sourceId),
  ));
  if (!source) {
    res.status(404).json({ error: "NOT_FOUND" });
    return;
  }
  if (source.revokedAt) {
    res.status(409).json({ error: "SOURCE_REVOKED" });
    return;
  }
  const now = new Date();
  if (input.enabled && !(
    input.domainVerified
    && input.privacyReviewed
    && input.signingSecretInstalled
    && source.signingSecretCiphertext
  )) {
    res.status(400).json({ error: "SOURCE_PREREQUISITES_REQUIRED" });
    return;
  }
  const [updated] = await db.update(websiteLeadSources).set({
    enabled: input.enabled,
    ...(input.enabled ? {
      domainVerifiedAt: now,
      privacyReviewedAt: now,
      signingSecretInstalledAt: now,
    } : {}),
    updatedAt: now,
  }).where(and(
    eq(websiteLeadSources.userId, uid),
    eq(websiteLeadSources.id, sourceId),
  )).returning();
  res.json(UpdateWebsiteLeadSourceActivationResponse.parse(sourceResponse(updated!)));
});

admin.delete("/developer/website-lead-sources/:sourceId", async (req, res): Promise<void> => {
  const { sourceId } = RevokeWebsiteLeadSourceParams.parse(req.params);
  const [source] = await db.update(websiteLeadSources).set({
    enabled: false,
    revokedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(websiteLeadSources.userId, userId(req)),
    eq(websiteLeadSources.id, sourceId),
  )).returning();
  if (!source) {
    res.status(404).json({ error: "NOT_FOUND" });
    return;
  }
  res.json(UpdateWebsiteLeadSourceActivationResponse.parse(sourceResponse(source)));
});

function setCorsOrigin(res: any, origin: string) {
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
}

external.options("/v1/website-leads/:sourceId", async (req, res): Promise<void> => {
  const sourceId = Array.isArray(req.params.sourceId) ? req.params.sourceId[0] : req.params.sourceId;
  const origin = req.get("origin");
  if (!sourceId || !origin) {
    publicFailure(res, 403, req, "PREFLIGHT_HEADERS_MISSING");
    return;
  }
  const [source] = await db.select({
    origin: websiteLeadSources.origin,
    enabled: websiteLeadSources.enabled,
    revokedAt: websiteLeadSources.revokedAt,
  }).from(websiteLeadSources).where(eq(websiteLeadSources.id, sourceId));
  if (!source || !source.enabled || source.revokedAt || source.origin !== origin) {
    publicFailure(res, 403, req, "PREFLIGHT_ORIGIN_REJECTED");
    return;
  }
  setCorsOrigin(res, origin);
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Nextform-Timestamp, X-Nextform-Nonce, X-Nextform-Signature");
  res.setHeader("Access-Control-Max-Age", "300");
  res.status(204).end();
});

external.post("/v1/website-leads/:sourceId", async (req, res): Promise<void> => {
  const sourceId = Array.isArray(req.params.sourceId) ? req.params.sourceId[0] : req.params.sourceId;
  const origin = req.get("origin");
  const timestampHeader = req.get("x-nextform-timestamp") ?? "";
  const nonce = req.get("x-nextform-nonce") ?? "";
  const signature = req.get("x-nextform-signature");
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (
    !sourceId
    || !origin
    || !rawBody
    || !/^\d{10,13}$/.test(timestampHeader)
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(nonce)
    || !req.is("application/json")
  ) {
    publicFailure(res, 401, req, "REQUEST_HEADERS_INVALID");
    return;
  }
  const timestampMs = timestampHeader.length === 10 ? Number(timestampHeader) * 1000 : Number(timestampHeader);
  if (!Number.isSafeInteger(timestampMs) || Math.abs(Date.now() - timestampMs) > CLOCK_SKEW_MS) {
    publicFailure(res, 401, req, "TIMESTAMP_REJECTED");
    return;
  }
  const [source] = await db.select().from(websiteLeadSources).where(eq(websiteLeadSources.id, sourceId));
  if (
    !source
    || !source.enabled
    || source.revokedAt
    || source.origin !== origin
    || !source.signingSecretCiphertext
    || !source.signingSecretIv
    || !source.signingSecretTag
  ) {
    publicFailure(res, 401, req, "SOURCE_INACTIVE_OR_ORIGIN_REJECTED");
    return;
  }
  setCorsOrigin(res, origin);
  let secret: string;
  try {
    secret = decryptIntegrationValue(
      source.signingSecretCiphertext,
      source.signingSecretIv,
      source.signingSecretTag,
      `website-lead-source:${source.id}`,
    );
  } catch {
    publicFailure(res, 401, req, "SOURCE_SECRET_UNAVAILABLE");
    return;
  }
  if (!verifyWebsiteLeadSignature(rawBody, timestampHeader, nonce, signature, secret)) {
    publicFailure(res, 401, req, "SIGNATURE_REJECTED");
    return;
  }

  const parsed = ReceiveWebsiteLeadBody.safeParse(req.body);
  if (!parsed.success) {
    publicFailure(res, 400, req, "PAYLOAD_INVALID");
    return;
  }
  const input = parsed.data;
  if (
    input.consent !== true
    || input.privacyNoticeVersion !== source.privacyNoticeVersion
    || (!input.email?.trim() && !input.phone?.trim())
    || !input.name.trim()
    || !input.message.trim()
  ) {
    publicFailure(res, 400, req, "CONSENT_OR_CONTACT_INVALID");
    return;
  }

  const now = new Date();
  const nonceHash = createHash("sha256").update(nonce).digest("hex");
  const outcome = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(websiteLeadSources).where(and(
      eq(websiteLeadSources.userId, source.userId),
      eq(websiteLeadSources.id, source.id),
      eq(websiteLeadSources.enabled, true),
    )).for("update");
    if (!current || current.revokedAt) return "inactive" as const;
    if (current.origin !== origin || current.privacyNoticeVersion !== input.privacyNoticeVersion) return "inactive" as const;
    const windowExpired = !current.requestWindowStartedAt
      || now.getTime() - current.requestWindowStartedAt.getTime() >= RATE_WINDOW_MS;
    const count = windowExpired ? 0 : current.requestCount;
    if (count >= RATE_LIMIT) return "limited" as const;
    await tx.update(websiteLeadSources).set({
      requestWindowStartedAt: windowExpired ? now : current.requestWindowStartedAt,
      requestCount: count + 1,
      updatedAt: now,
    }).where(and(
      eq(websiteLeadSources.userId, current.userId),
      eq(websiteLeadSources.id, current.id),
    ));
    const [existingReceipt] = await tx.select({ id: websiteLeadSubmissionReceipts.id })
      .from(websiteLeadSubmissionReceipts).where(and(
        eq(websiteLeadSubmissionReceipts.sourceId, current.id),
        eq(websiteLeadSubmissionReceipts.nonceHash, nonceHash),
      ));
    if (existingReceipt) return "replay" as const;
    if (input.website?.trim()) {
      await tx.insert(websiteLeadSubmissionReceipts).values({
        id: randomUUID(),
        userId: current.userId,
        sourceId: current.id,
        nonceHash,
        leadId: null,
        privacyNoticeVersion: input.privacyNoticeVersion,
        consentedAt: now,
        receivedAt: now,
        spam: true,
      });
      return "accepted" as const;
    }

    await userLock(tx, current.userId);
    const emailKey = input.email?.normalize("NFKC").trim().toLocaleLowerCase() || null;
    const phoneRaw = input.phone?.normalize("NFKC").trim() || null;
    const phoneDigits = phoneRaw?.replace(/\D/g, "") || null;
    const phoneKey = phoneDigits
      ? phoneRaw?.startsWith("+") ? `+${phoneDigits}` : phoneDigits.startsWith("00") ? `+${phoneDigits.slice(2)}` : phoneDigits
      : null;
    const identityConditions = [
      emailKey ? eq(leadInbox.emailKey, emailKey) : undefined,
      phoneKey ? eq(leadInbox.phoneKey, phoneKey) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> => Boolean(condition));
    const matches = await tx.select().from(leadInbox).where(and(
      eq(leadInbox.userId, current.userId),
      or(...identityConditions)!,
    ));
    const matchingIds = [...new Set(matches.map((match) => match.id))];
    if (matchingIds.length > 1) return "conflict" as const;
    const receivedAt = new Date(timestampMs);
    let leadId: string;
    if (matchingIds.length === 1) {
      const existing = matches.find((match) => match.id === matchingIds[0])!;
      leadId = existing.id;
      await tx.update(leadInbox).set({
        name: existing.name || input.name.trim(),
        companyName: existing.companyName || input.companyName?.trim() || null,
        email: existing.email || input.email?.trim() || null,
        emailKey: existing.emailKey || emailKey,
        phone: existing.phone || input.phone?.trim() || null,
        phoneKey: existing.phoneKey || phoneKey,
        ...(receivedAt >= existing.lastMessageAt ? {
          lastSource: "website",
          lastMessage: input.message.trim(),
          lastMessageAt: receivedAt,
        } : {}),
        updatedAt: now,
      }).where(and(
        eq(leadInbox.userId, current.userId),
        eq(leadInbox.id, existing.id),
      ));
    } else {
      leadId = randomUUID();
      await tx.insert(leadInbox).values({
        userId: current.userId,
        id: leadId,
        source: "website",
        receivedAt,
        name: input.name.trim(),
        companyName: input.companyName?.trim() || null,
        email: input.email?.trim() || null,
        emailKey,
        phone: input.phone?.trim() || null,
        phoneKey,
        originalMessage: input.message.trim(),
        lastSource: "website",
        lastMessage: input.message.trim(),
        lastMessageAt: receivedAt,
        status: "new",
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.insert(leadInboxMessages).values({
      userId: current.userId,
      id: randomUUID(),
      leadId,
      source: "website",
      messageReference: `website:${current.id}:${nonceHash}`,
      receivedAt,
      originalMessage: input.message.trim(),
      createdAt: now,
    });
    await tx.insert(websiteLeadSubmissionReceipts).values({
      id: randomUUID(),
      userId: current.userId,
      sourceId: current.id,
      nonceHash,
      leadId,
      privacyNoticeVersion: input.privacyNoticeVersion,
      consentedAt: now,
      receivedAt: now,
      spam: false,
    });
    return "accepted" as const;
  });

  if (outcome === "limited") {
    publicFailure(res, 429, req, "RATE_LIMITED");
    return;
  }
  if (outcome !== "accepted") {
    publicFailure(res, outcome === "replay" ? 409 : 401, req, outcome === "replay" ? "REPLAY_REJECTED" : "SOURCE_INACTIVE");
    return;
  }
  res.status(202).json(ReceiveWebsiteLeadResponse.parse({ accepted: true }));
});

export { admin as websiteLeadSourcesRouter, external as websiteLeadsRouter };
