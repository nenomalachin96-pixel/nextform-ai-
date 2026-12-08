import { timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import { z } from "zod";
import { db, integrationConnections } from "@workspace/db";
import { verifyMetaWebhookSignature } from "../lib/integrationSecurity";
import { queueInstagramMessagePreview } from "./integration-automations";
import { decryptProviderToken } from "../lib/integrationProviders";
import { readInstagramSender } from "../lib/metaInstagram";

const router: IRouter = Router();
const REQUIRED_SCOPES = [
  "instagram_basic",
  "instagram_manage_messages",
  "pages_show_list",
] as const;

const InstagramWebhookBody = z.object({
  object: z.literal("instagram"),
  entry: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    messaging: z.array(z.object({
      sender: z.object({ id: z.string().trim().min(1).max(200) }),
      recipient: z.object({ id: z.string().trim().min(1).max(200) }),
      timestamp: z.number().finite().positive(),
      message: z.object({
        mid: z.string().trim().min(1).max(200),
        text: z.string().max(8_000).optional(),
        is_echo: z.boolean().optional(),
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

router.get("/webhooks/meta/instagram", (req, res): void => {
  const appSecret = process.env.META_APP_SECRET?.trim();
  const verifyToken = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN?.trim();
  const mode = stringQuery(req, "hub.mode");
  const receivedToken = stringQuery(req, "hub.verify_token");
  const challenge = stringQuery(req, "hub.challenge");
  if (!appSecret || !verifyToken || mode !== "subscribe" || !receivedToken || !challenge
    || challenge.length > 256 || !constantTimeEqual(receivedToken, verifyToken)) {
    req.log.warn({ code: "INSTAGRAM_WEBHOOK_CHALLENGE_REJECTED" }, "Instagram webhook challenge rejected");
    res.status(403).json({ error: "WEBHOOK_CHALLENGE_REJECTED" });
    return;
  }
  res.status(200).type("text/plain").send(challenge);
});

router.post("/webhooks/meta/instagram", async (req, res): Promise<void> => {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret || process.env.INSTAGRAM_WEBHOOKS_APPROVED !== "true") {
    res.status(503).json({ error: "WEBHOOK_NOT_ENABLED" });
    return;
  }
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !req.is("application/json") || rawBody.length > 1_000_000
    || !verifyMetaWebhookSignature(rawBody, req.get("x-hub-signature-256"), appSecret)) {
    req.log.warn({ code: "INSTAGRAM_WEBHOOK_SIGNATURE_REJECTED" }, "Instagram webhook request rejected");
    res.status(401).json({ error: "WEBHOOK_REJECTED" });
    return;
  }

  const parsed = InstagramWebhookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "WEBHOOK_PAYLOAD_INVALID" });
    return;
  }

  for (const entry of parsed.data.entry) {
    const connections = await db.select().from(integrationConnections).where(and(
      eq(integrationConnections.provider, "instagram_graph"),
      eq(integrationConnections.externalAccountId, entry.id),
      eq(integrationConnections.status, "connected"),
    ));
    const authorized = connections.filter((connection) =>
      REQUIRED_SCOPES.every((scope) => connection.scopes.includes(scope)));
    if (!authorized.length) continue;

    for (const event of entry.messaging ?? []) {
      if (event.message.is_echo || !event.message.text?.trim()
        || event.sender.id === event.recipient.id || event.recipient.id !== entry.id) continue;
      const text = event.message.text.trim().slice(0, 8_000);
      const receivedAt = new Date(event.timestamp);
      for (const connection of authorized) {
        let sender: Awaited<ReturnType<typeof readInstagramSender>> = null;
        try {
          const token = decryptProviderToken(connection.accessTokenCiphertext, connection.accessTokenIv,
            connection.accessTokenTag, "instagram_graph");
          sender = await readInstagramSender(token, entry.id, event.sender.id);
        } catch {
          sender = null;
        }
        const payload = {
          name: sender?.name ?? (sender?.username ? `@${sender.username}` : "Instagram contact"),
          username: sender?.username ? `@${sender.username}` : `instagram:${event.sender.id}`,
          originalMessage: text,
          receivedAt: Number.isNaN(receivedAt.getTime()) ? undefined : receivedAt.toISOString(),
        };
        await queueInstagramMessagePreview(
          connection.userId,
          entry.id,
          event.message.mid,
          payload,
        );
      }
    }
  }

  res.status(200).json({ received: true });
});

export default router;
