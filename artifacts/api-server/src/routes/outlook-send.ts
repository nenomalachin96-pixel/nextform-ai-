// Send an email to a client from the owner's connected Outlook (Microsoft
// Graph /me/sendMail). Always an explicit action: the UI asks for
// confirmation and the request must carry confirmed: true.
import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { z } from "zod";
import { db, integrationAuditLogs } from "@workspace/db";
import { isTestDataScope, privateAccess, realUserId } from "../middlewares/privateAccess";
import { OUTLOOK_SEND_SCOPE, sendOutlookEmail } from "../lib/mailer";

const router: IRouter = Router();

const SendBody = z.object({
  to: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(255),
  body: z.string().min(1).max(100_000),
  confirmed: z.literal(true),
});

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
  let status = "success";
  let code: string | null = null;
  try {
    await sendOutlookEmail(uid, { to, subject, text: body, saveToSentItems: true });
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
  res.json({ sent: true });
});

export default router;
