import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { and, asc, eq, lte } from "drizzle-orm";
import { apiWebhooks, db, domainEvents, webhookDeliveries, type AiEventType } from "@workspace/db";
import { logger } from "./logger";

const RETRY_DELAYS_MS = [30_000, 5 * 60_000, 30 * 60_000];
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

export function webhookWorkerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "test") return false;
  if (env.NEXTFORM_ENABLE_WEBHOOK_WORKER === "0") return false;
  if (env.NODE_ENV === "production") return true;
  return env.NEXTFORM_ENABLE_WEBHOOK_WORKER === "1";
}

function encryptionKey(): Buffer {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret) throw Object.assign(new Error("WEBHOOK_SIGNING_UNAVAILABLE"), { code: "WEBHOOK_SIGNING_UNAVAILABLE" });
  return createHmac("sha256", "nextform-ai-webhook-encryption-v1").update(secret).digest();
}

export function encryptWebhookSecret(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptWebhookSecret(ciphertext: string, iv: string, tag: string) {
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function publicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2))) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  return true;
}

export async function validateWebhookTarget(rawUrl: string) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error("WEBHOOK_URL_INVALID"), { status: 400, code: "WEBHOOK_URL_INVALID" });
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    (url.port && url.port !== "443") ||
    url.username ||
    url.password ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".test") ||
    hostname.endsWith(".invalid") ||
    isIP(hostname) === 6
  ) {
    throw Object.assign(new Error("WEBHOOK_URL_BLOCKED"), { status: 400, code: "WEBHOOK_URL_BLOCKED" });
  }
  try {
    const addresses = isIP(hostname) === 4
      ? [{ address: hostname, family: 4 }]
      : await lookup(hostname, { all: true, verbatim: true });
    const publicAddress = addresses.find((item) => item.family === 4 && publicIpv4(item.address));
    if (!publicAddress) {
      throw Object.assign(new Error("WEBHOOK_URL_BLOCKED"), { status: 400, code: "WEBHOOK_URL_BLOCKED" });
    }
    return { url, address: publicAddress.address };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error as { code: unknown }).code === "WEBHOOK_URL_BLOCKED") {
      throw error;
    }
    throw Object.assign(new Error("WEBHOOK_DNS_FAILED"), { status: 400, code: "WEBHOOK_DNS_FAILED" });
  }
}

async function sendWebhook(
  targetUrl: string,
  address: string,
  secret: string,
  body: string,
  timestamp: string,
): Promise<number> {
  const url = new URL(targetUrl);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return new Promise((resolve, reject) => {
    const request = httpsRequest({
      hostname: url.hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: "POST",
      servername: url.hostname,
      rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "X-Nextform-Timestamp": timestamp,
        "X-Nextform-Signature": `sha256=${signature}`,
      },
    }, (response) => {
      const status = response.statusCode ?? 0;
      response.resume();
      response.on("end", () => {
        if (status >= 200 && status < 300) resolve(status);
        else reject(Object.assign(new Error("WEBHOOK_HTTP_ERROR"), {
          code: status >= 500 ? "WEBHOOK_HTTP_5XX" : "WEBHOOK_HTTP_4XX",
          responseStatus: status,
        }));
      });
    });
    request.setTimeout(5000, () => request.destroy(Object.assign(new Error("WEBHOOK_TIMEOUT"), { code: "WEBHOOK_TIMEOUT" })));
    request.on("error", (error) => reject(error));
    request.end(body);
  });
}

export async function publishDomainEvent(
  userId: string,
  eventType: AiEventType,
  entityType: string,
  entityId: string,
) {
  const id = randomUUID();
  const createdAt = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(domainEvents).values({
      id,
      userId,
      eventType,
      entityType,
      entityId,
      payload: { resourceId: entityId },
      createdAt,
    });
    const subscriptions = await tx.select({ id: apiWebhooks.id }).from(apiWebhooks).where(and(
      eq(apiWebhooks.userId, userId),
      eq(apiWebhooks.enabled, true),
    ));
    for (const subscription of subscriptions) {
      const [hook] = await tx.select({ eventTypes: apiWebhooks.eventTypes }).from(apiWebhooks).where(and(
        eq(apiWebhooks.userId, userId),
        eq(apiWebhooks.id, subscription.id),
      ));
      if (!hook?.eventTypes.includes(eventType)) continue;
      await tx.insert(webhookDeliveries).values({
        id: randomUUID(),
        userId,
        webhookId: subscription.id,
        eventId: id,
      }).onConflictDoNothing();
    }
  });
  return id;
}

export async function processWebhookDeliveries(): Promise<void> {
  const now = new Date();
  const due = await db.select({
    delivery: webhookDeliveries,
    webhook: apiWebhooks,
    event: domainEvents,
  }).from(webhookDeliveries)
    .innerJoin(apiWebhooks, and(
      eq(apiWebhooks.id, webhookDeliveries.webhookId),
      eq(apiWebhooks.userId, webhookDeliveries.userId),
      eq(apiWebhooks.enabled, true),
    ))
    .innerJoin(domainEvents, and(
      eq(domainEvents.id, webhookDeliveries.eventId),
      eq(domainEvents.userId, webhookDeliveries.userId),
    ))
    .where(and(
      eq(webhookDeliveries.status, "pending"),
      lte(webhookDeliveries.nextAttemptAt, now),
    ))
    .orderBy(asc(webhookDeliveries.nextAttemptAt))
    .limit(10);

  for (const { delivery, webhook, event } of due) {
    const attemptedAt = new Date();
    const attempt = delivery.attempts + 1;
    try {
      const target = await validateWebhookTarget(webhook.targetUrl);
      const secret = decryptWebhookSecret(
        webhook.signingSecretCiphertext,
        webhook.signingSecretIv,
        webhook.signingSecretTag,
      );
      const body = JSON.stringify({
        id: event.id,
        type: event.eventType,
        entityType: event.entityType,
        entityId: event.entityId,
        createdAt: event.createdAt.toISOString(),
        data: event.payload,
      });
      const status = await sendWebhook(webhook.targetUrl, target.address, secret, body, attemptedAt.toISOString());
      await db.update(webhookDeliveries).set({
        status: "delivered",
        attempts: attempt,
        lastAttemptAt: attemptedAt,
        responseStatus: status,
        errorCode: null,
      }).where(eq(webhookDeliveries.id, delivery.id));
      await db.update(apiWebhooks).set({
        lastAttemptAt: attemptedAt,
        lastStatus: status,
        lastError: null,
      }).where(and(eq(apiWebhooks.id, webhook.id), eq(apiWebhooks.userId, webhook.userId)));
    } catch (error) {
      const rawErrorCode = error && typeof error === "object" && "code" in error &&
        typeof (error as { code: unknown }).code === "string"
        ? (error as { code: string }).code
        : "WEBHOOK_DELIVERY_FAILED";
      const allowedErrors = new Set([
        "WEBHOOK_URL_INVALID",
        "WEBHOOK_URL_BLOCKED",
        "WEBHOOK_DNS_FAILED",
        "WEBHOOK_SIGNING_UNAVAILABLE",
        "WEBHOOK_TIMEOUT",
        "WEBHOOK_HTTP_4XX",
        "WEBHOOK_HTTP_5XX",
      ]);
      const errorCode = allowedErrors.has(rawErrorCode) ? rawErrorCode : "WEBHOOK_DELIVERY_FAILED";
      const responseStatus = error && typeof error === "object" && "responseStatus" in error &&
        typeof (error as { responseStatus: unknown }).responseStatus === "number"
        ? (error as { responseStatus: number }).responseStatus
        : null;
      const exhausted = attempt >= MAX_ATTEMPTS || errorCode === "WEBHOOK_URL_BLOCKED";
      await db.update(webhookDeliveries).set({
        status: exhausted ? "failed" : "pending",
        attempts: attempt,
        nextAttemptAt: new Date(Date.now() + (RETRY_DELAYS_MS[attempt - 1] ?? 0)),
        lastAttemptAt: attemptedAt,
        responseStatus,
        errorCode,
      }).where(eq(webhookDeliveries.id, delivery.id));
      await db.update(apiWebhooks).set({
        lastAttemptAt: attemptedAt,
        lastStatus: responseStatus,
        lastError: errorCode,
      }).where(and(eq(apiWebhooks.id, webhook.id), eq(apiWebhooks.userId, webhook.userId)));
      logger.warn({ webhookId: webhook.id, deliveryId: delivery.id, errorCode }, "Webhook delivery failed");
    }
  }
}

export function startWebhookWorker() {
  if (!webhookWorkerEnabled()) {
    logger.info(
      { code: "WEBHOOK_WORKER_DISABLED" },
      "webhook delivery worker is disabled outside production unless explicitly enabled",
    );
    return;
  }
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void processWebhookDeliveries()
      .catch((error: unknown) => {
        const name = error && typeof error === "object" && "name" in error ? String(error.name) : "Error";
        logger.error({ name }, "Webhook worker failed");
      })
      .finally(() => { running = false; });
  }, 10_000);
  timer.unref();
}
