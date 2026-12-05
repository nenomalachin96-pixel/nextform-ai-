// Transactional email through the Resend HTTP API (no SDK dependency).
// Needs RESEND_API_KEY and EMAIL_FROM (a sender on a domain verified in Resend).

export function isMailerConfigured() {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export async function sendEmail(input: { to: string; subject: string; text: string; html: string }) {
  if (!isMailerConfigured()) throw new Error("EMAIL_NOT_CONFIGURED");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: process.env.EMAIL_FROM!.trim(), to: [input.to], subject: input.subject, text: input.text, html: input.html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`EMAIL_SEND_FAILED_${response.status}`);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function passwordResetEmail(link: string, minutes: number) {
  const subject = "NEXTFORM AI — Recuperar contraseña / Recupero password";
  const text = [
    "Hemos recibido una solicitud para restablecer la contraseña de tu cuenta NEXTFORM AI.",
    `Abre este enlace (caduca en ${minutes} minutos, un solo uso):`,
    link,
    "",
    "Abbiamo ricevuto una richiesta di reimpostazione della password del tuo account NEXTFORM AI.",
    `Apri questo link (scade tra ${minutes} minuti, monouso):`,
    link,
    "",
    "Si no lo has pedido tú, ignora este correo. / Se non l'hai richiesto tu, ignora questa email.",
  ].join("\n");
  const safe = escapeHtml(link);
  const html = `<div style="font-family:system-ui,sans-serif;max-width:520px;line-height:1.5">
<h2>NEXTFORM AI</h2>
<p>Hemos recibido una solicitud para restablecer tu contraseña. El enlace caduca en ${minutes} minutos y solo se puede usar una vez.</p>
<p>Abbiamo ricevuto una richiesta di reimpostazione della password. Il link scade tra ${minutes} minuti ed è monouso.</p>
<p><a href="${safe}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;border-radius:6px;text-decoration:none">Restablecer / Reimposta password</a></p>
<p style="font-size:12px;color:#666;word-break:break-all">${safe}</p>
<p style="font-size:12px;color:#666">Si no lo has pedido tú, ignora este correo. / Se non l'hai richiesto tu, ignora questa email.</p>
</div>`;
  return { subject, text, html };
}
