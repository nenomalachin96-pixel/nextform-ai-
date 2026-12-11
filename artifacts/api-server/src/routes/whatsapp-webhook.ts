import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import { z } from "zod";
import { db, integrationConnections } from "@workspace/db";
import { verifyMetaWebhookSignature } from "../lib/integrationSecurity";
import { queueSocialMessagePreview } from "./integration-automations";

const router: IRouter = Router();

const WhatsAppWebhookBody = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    changes: z.array(z.object({
      field: z.string().max(100),
      value: z.object({
        metadata: z.object({ phone_number_id: z.string().max(200).optional() }).passthrough().optional(),
        contacts: z.array(z.object({
          wa_id: z.string().max(40).optional(),
          profile: z.object({ name: z.string().max(200).optional() }).passthrough().optional(),
        }).passthrough()).optional(),
        messages: z.array(z.object({
          from: z.string().trim().min(1).max(40),
          id: z.string().trim().min(1).max(300),
          timestamp: z.string().max(20).optional(),
          type: z.string().max(40),
          text: z.object({ body: z.string().max(8_000) }).passthrough().optional(),
        }).passthrough()).optional(),
      }).passthrough(),
    }).passthrough()).optional(),
  }).passthrough()),
}).passthrough();

function constantTimeEqual(left: string, right: string) {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function stringQuery(req: Request, key: string): string | null {
  const value = req.query[key];
  return typeof value === "string" ? value : null;
}

router.get("/webhooks/meta/whatsapp", (req, res): void => {
  const appSecret = process.env.META_APP_SECRET?.trim();
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
  const mode = stringQuery(req, "hub.mode");
  const receivedToken = stringQuery(req, "hub.verify_token");
  const challenge = stringQuery(req, "hub.challenge");
  if (!appSecret || !verifyToken || mode !== "subscribe" || !receivedToken || !challenge
    || challenge.length > 256 || !constantTimeEqual(receivedToken, verifyToken)) {
    req.log.warn({ code: "WHATSAPP_WEBHOOK_CHALLENGE_REJECTED" }, "WhatsApp webhook challenge rejected");
    res.status(403).json({ error: "WEBHOOK_CHALLENGE_REJECTED" });
    return;
  }
  res.status(200).type("text/plain").send(challenge);
});

router.post("/webhooks/meta/whatsapp", async (req, res): Promise<void> => {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret || !process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim()) {
    res.status(503).json({ error: "WEBHOOK_NOT_ENABLED" });
    return;
  }
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !req.is("application/json") || rawBody.length > 1_000_000
    || !verifyMetaWebhookSignature(rawBody, req.get("x-hub-signature-256"), appSecret)) {
    req.log.warn({ code: "WHATSAPP_WEBHOOK_SIGNATURE_REJECTED" }, "WhatsApp webhook request rejected");
    res.status(401).json({ error: "WEBHOOK_REJECTED" });
    return;
  }
  const parsed = WhatsAppWebhookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "WEBHOOK_PAYLOAD_INVALID" });
    return;
  }

  for (const entry of parsed.data.entry) {
    // The connection stores the WhatsApp Business Account id, which Meta sends as entry.id.
    const connections = await db.select().from(integrationConnections).where(and(
      eq(integrationConnections.provider, "whatsapp_cloud"),
      eq(integrationConnections.externalAccountId, entry.id),
      eq(integrationConnections.status, "connected"),
    ));
    if (!connections.length) continue;
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      const contacts = change.value.contacts ?? [];
      for (const message of change.value.messages ?? []) {
        const body = message.type === "text" ? message.text?.body?.trim() : "";
        const text = body || (message.type !== "text" ? `[${message.type}]` : "");
        if (!text) continue;
        const contact = contacts.find((item) => item.wa_id === message.from) ?? contacts[0];
        const seconds = Number(message.timestamp);
        const receivedAt = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
        const digits = message.from.replace(/\D/g, "");
        const payload = {
          name: contact?.profile?.name?.trim() || `+${digits}`,
          phone: `+${digits}`,
          originalMessage: text.slice(0, 8_000),
          receivedAt: receivedAt?.toISOString(),
        };
        for (const connection of connections) {
          await queueSocialMessagePreview("whatsapp", connection.userId, entry.id, message.id, payload);
        }
      }
    }
  }
  res.status(200).json({ received: true });
});

export default router;
