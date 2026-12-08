// Send an email to a client from the owner's connected Outlook (Microsoft
// Graph /me/sendMail). Always an explicit action: the UI asks for
// confirmation and the request must carry confirmed: true.
import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, documentAttachments, integrationAuditLogs, workSettings } from "@workspace/db";
import { isTestDataScope, privateAccess, realUserId } from "../middlewares/privateAccess";
import {
  MAX_OUTLOOK_ATTACHMENT_BYTES,
  MAX_OUTLOOK_ATTACHMENTS,
  OUTLOOK_SEND_SCOPE,
  sendOutlookEmail,
  type OutlookFileAttachment,
} from "../lib/mailer";
import { PrivateObjectStorage } from "../lib/privateObjectStorage";

const router: IRouter = Router();

const SendBody = z.object({
  to: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(255),
  body: z.string().min(1).max(100_000),
  attachmentIds: z.array(z.string().uuid()).max(MAX_OUTLOOK_ATTACHMENTS).optional(),
  confirmed: z.literal(true),
});

class AttachmentError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}

let storage: PrivateObjectStorage | null = null;

/** Loads the owner's ready documents (never someone else's) to attach to the email. */
export async function loadEmailAttachments(uid: string, ids: string[]): Promise<OutlookFileAttachment[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db.select().from(documentAttachments).where(and(
    eq(documentAttachments.userId, uid),
    eq(documentAttachments.status, "ready"),
    inArray(documentAttachments.id, unique),
  ));
  if (rows.length !== unique.length) throw new AttachmentError("ATTACHMENT_NOT_FOUND", 404);
  const total = rows.reduce((sum, row) => sum + row.fileSize, 0);
  if (total > MAX_OUTLOOK_ATTACHMENT_BYTES) throw new AttachmentError("ATTACHMENTS_TOO_LARGE", 413);
  storage ??= new PrivateObjectStorage();
  const files: OutlookFileAttachment[] = [];
  for (const id of unique) {
    const row = rows.find((item) => item.id === id)!;
    let content: Buffer;
    try {
      [content] = await storage.fileForPath(row.objectPath).download();
    } catch {
      throw new AttachmentError("ATTACHMENT_STORAGE_UNAVAILABLE", 503);
    }
    if (content.length > MAX_OUTLOOK_ATTACHMENT_BYTES) throw new AttachmentError("ATTACHMENTS_TOO_LARGE", 413);
    files.push({ name: row.fileName, contentType: row.mimeType, content });
  }
  if (files.reduce((sum, file) => sum + file.content.length, 0) > MAX_OUTLOOK_ATTACHMENT_BYTES) {
    throw new AttachmentError("ATTACHMENTS_TOO_LARGE", 413);
  }
  return files;
}

function errorCode(error: unknown) {
  const code = (error as { code?: unknown })?.code ?? (error instanceof Error ? error.message : "");
  if (code === "INTEGRATION_NOT_CONNECTED" || code === "INTEGRATION_TOKEN_EXPIRED") return code;
  if (code === "OUTLOOK_PERMISSION_REQUIRED") return "OUTLOOK_SEND_PERMISSION_REQUIRED";
  return "OUTLOOK_SEND_FAILED";
}

router.post("/integration-hub/outlook-email/send", privateAccess, async (req, res): Promise<void> => {
  if (isTestDataScope(req)) {
    res.status(403).json({ error: "OUTLOOK_SEND_NOT_ALLOWED_IN_TEST_SCOPE" });
    return;
  }
  const parsed = SendBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_EMAIL_INPUT" });
    return;
  }
  const uid = realUserId(req);
  const { to, subject, body } = parsed.data;
  let attachments: OutlookFileAttachment[];
  try {
    attachments = await loadEmailAttachments(uid, parsed.data.attachmentIds ?? []);
  } catch (error) {
    if (error instanceof AttachmentError) {
      res.status(error.status).json({ error: error.code });
      return;
    }
    throw error;
  }
  let status = "success";
  let code: string | null = null;
  try {
    const [settings] = await db.select({ emailSignature: workSettings.emailSignature })
      .from(workSettings).where(eq(workSettings.userId, uid)).limit(1);
    await sendOutlookEmail(uid, { to, subject, text: body, signature: settings?.emailSignature, saveToSentItems: true, attachments });
  } catch (error) {
    status = "error";
    code = errorCode(error);
    req.log.warn({ code }, "Outlook send failed");
  }
  await db.insert(integrationAuditLogs).values({
    id: randomUUID(), userId: uid, provider: "microsoft_graph", action: "outlook_email_send",
    status, errorCode: code, createdAt: new Date(),
  }).catch(() => undefined);
  if (code) {
    res.status(code === "OUTLOOK_SEND_FAILED" ? 502 : 409).json({ error: code, scope: OUTLOOK_SEND_SCOPE });
    return;
  }
  res.json({ sent: true, attachmentCount: attachments.length });
});

// Signature shown under the logo; stored per account (real user, never the test scope).
router.get("/integration-hub/outlook-email/signature", privateAccess, async (req, res): Promise<void> => {
  const [settings] = await db.select({ emailSignature: workSettings.emailSignature })
    .from(workSettings).where(eq(workSettings.userId, realUserId(req))).limit(1);
  res.json({ signature: settings?.emailSignature ?? "" });
});

router.put("/integration-hub/outlook-email/signature", privateAccess, async (req, res): Promise<void> => {
  if (isTestDataScope(req)) {
    res.status(403).json({ error: "OUTLOOK_SEND_NOT_ALLOWED_IN_TEST_SCOPE" });
    return;
  }
  const parsed = z.object({ signature: z.string().max(2000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "INVALID_SIGNATURE" });
    return;
  }
  const signature = parsed.data.signature.replace(/\r\n?/g, "\n").trim();
  await db.insert(workSettings).values({ userId: realUserId(req), emailSignature: signature })
    .onConflictDoUpdate({ target: workSettings.userId, set: { emailSignature: signature } });
  res.json({ signature });
});

export default router;
