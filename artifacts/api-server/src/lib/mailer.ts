// Transactional email sent from the owner's connected Outlook account
// (Microsoft Graph /me/sendMail, delegated Mail.Send permission).
import { and, eq, sql } from "drizzle-orm";
import { db, integrationConnections } from "@workspace/db";
import { microsoftAccessToken } from "./microsoftAccessToken";

export const OUTLOOK_SEND_SCOPE = "Mail.Send";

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
  input: { to: string; subject: string; html?: string; text?: string; saveToSentItems?: boolean },
) {
  const send = (token: string) => fetch("https://graph.microsoft.com/v1.0/me/sendMail", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject: input.subject,
        body: input.html !== undefined
          ? { contentType: "HTML", content: input.html }
          : { contentType: "Text", content: input.text ?? "" },
        toRecipients: [{ emailAddress: { address: input.to } }],
      },
      saveToSentItems: input.saveToSentItems ?? false,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const token = await microsoftAccessToken(userId, OUTLOOK_SEND_SCOPE);
  let response = await send(token);
  if (response.status === 401) response = await send(await microsoftAccessToken(userId, OUTLOOK_SEND_SCOPE, token));
  if (!response.ok) throw new Error(`OUTLOOK_SEND_FAILED_${response.status}`);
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
