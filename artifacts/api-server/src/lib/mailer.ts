// Transactional email sent from the owner's connected Outlook account
// (Microsoft Graph /me/sendMail, delegated Mail.Send permission).
import { and, eq, sql } from "drizzle-orm";
import { db, integrationConnections } from "@workspace/db";
import { microsoftAccessToken } from "./microsoftAccessToken";
import { EMAIL_LOGO_JPEG_BASE64 } from "./emailLogo";

export const OUTLOOK_SEND_SCOPE = "Mail.Send";
// Graph sendMail accepts requests up to ~4 MB; base64 adds a third, so keep raw files under 3 MB.
export const MAX_OUTLOOK_ATTACHMENTS = 5;
export const MAX_OUTLOOK_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export type OutlookFileAttachment = { name: string; contentType: string; content: Buffer };
const EMAIL_LOGO_CID = "nextform-logo";

// Global check (not per email) so the answer never reveals which accounts exist.
export async function isOutlookSenderReady() {
  const [row] = await db.select({ userId: integrationConnections.userId }).from(integrationConnections).where(and(
    eq(integrationConnections.provider, "microsoft_graph"),
    eq(integrationConnections.status, "connected"),
    sql`${integrationConnections.scopes} @> ${JSON.stringify([OUTLOOK_SEND_SCOPE])}::jsonb`,
  )).limit(1);
  return Boolean(row);
}

export async function sendOutlookEmail(
  userId: string,
  input: {
    to: string; subject: string; html?: string; text?: string; signature?: string; saveToSentItems?: boolean;
    attachments?: OutlookFileAttachment[];
  },
) {
  // Every email is HTML with the NEXTFORM logo at the bottom, embedded as an
  // inline attachment (cid:) so it shows without "load external images".
  // Line breaks as <br> (and leading spaces as &nbsp;): many clients drop white-space:pre-wrap.
  const inner = input.html ?? `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5">${textToHtml(input.text ?? "")}</div>`;
  const signature = input.signature?.trim()
    ? `<tr><td style="padding-top:10px;font-family:Segoe UI,Arial,sans-serif;font-size:13px;line-height:1.45;color:#444">${textToHtml(input.signature.trim())}</td></tr>`
    : "";
  const content = `${inner}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px"><tr><td>
<img src="cid:${EMAIL_LOGO_CID}" alt="NEXTFORM AI" width="120" height="120" style="display:block;width:120px;height:120px;border:0;border-radius:8px">
</td></tr>${signature}</table>`;
  const send = (token: string) => fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: input.subject,
        body: { contentType: "HTML", content },
        toRecipients: [{ emailAddress: { address: input.to } }],
        attachments: [{
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: "nextform-logo.jpg",
          contentType: "image/jpeg",
          contentBytes: EMAIL_LOGO_JPEG_BASE64,
          contentId: EMAIL_LOGO_CID,
          isInline: true,
        }, ...(input.attachments ?? []).map((file) => ({
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: file.name,
          contentType: file.contentType,
          contentBytes: file.content.toString("base64"),
        }))],
      },
      saveToSentItems: input.saveToSentItems ?? false,
    }),
    signal: AbortSignal.timeout(input.attachments?.length ? 45_000 : 15_000),
  });
  const token = await microsoftAccessToken(userId, OUTLOOK_SEND_SCOPE);
  let response = await send(token);
  if (response.status === 401) response = await send(await microsoftAccessToken(userId, OUTLOOK_SEND_SCOPE, token));
  if (!response.ok) throw new Error(`OUTLOOK_SEND_FAILED_${response.status}`);
}

// Line breaks as <br> (leading spaces as &nbsp;): many clients drop white-space:pre-wrap.
function textToHtml(text: string) {
  return escapeHtml(text.replace(/\r\n?/g, "\n"))
    .split("\n").map((line) => line.replace(/^ +/, (s) => "&nbsp;".repeat(s.length))).join("<br>\n");
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function passwordResetEmail(link: string, minutes: number) {
  const subject = "NEXTFORM AI — Recuperar contraseña / Recupero password";
  const safe = escapeHtml(link);
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;line-height:1.5">
<h2>NEXTFORM AI</h2>
<p>Hemos recibido una solicitud para restablecer tu contraseña. El enlace caduca en ${minutes} minutos y solo se puede usar una vez.</p>
<p>Abbiamo ricevuto una richiesta di reimpostazione della password. Il link scade tra ${minutes} minuti ed è monouso.</p>
<p><a href="${safe}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;border-radius:6px;text-decoration:none">Restablecer / Reimposta password</a></p>
<p style="font-size:12px;color:#666;word-break:break-all">${safe}</p>
<p style="font-size:12px;color:#666">Si no lo has pedido tú, ignora este correo. / Se non l'hai richiesto tu, ignora questa email.</p>
</div>`;
  return { subject, html };
}
