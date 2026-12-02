// Envío de correos transaccionales desde Edge Functions mediante la API HTTPS del proveedor.
// Las Edge Functions no pueden abrir conexiones SMTP salientes (puertos 25/587), por eso se usa la
// API del mismo proveedor que se configure como SMTP de Supabase Auth (Brevo o Resend).
//
// Secretos (Supabase → Edge Functions → Secrets; nunca en el repositorio):
//   MAIL_PROVIDER    "brevo" | "resend"
//   MAIL_API_KEY     clave de API del proveedor
//   MAIL_FROM_EMAIL  remitente verificado en el proveedor (p. ej. no-reply@tudominio.com)
//   MAIL_FROM_NAME   opcional, por defecto "U3M · Urbano Beat Maker"

export type Mail = { to: string; subject: string; html: string; text: string };
export type SendResult = { ok: true; id?: string } | { ok: false; error: string; status?: number };

const env = (k: string) => (Deno.env.get(k) ?? "").trim();

export function mailerConfigured(): boolean {
  return ["brevo", "resend"].includes(env("MAIL_PROVIDER").toLowerCase()) && !!env("MAIL_API_KEY") &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env("MAIL_FROM_EMAIL"));
}

export async function sendMail(mail: Mail, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  if (!mailerConfigured()) return { ok: false, error: "not_configured" };
  const provider = env("MAIL_PROVIDER").toLowerCase();
  const key = env("MAIL_API_KEY");
  const fromEmail = env("MAIL_FROM_EMAIL");
  const fromName = env("MAIL_FROM_NAME") || "U3M · Urbano Beat Maker";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = provider === "brevo"
      ? await fetchImpl("https://api.brevo.com/v3/smtp/email", {
        method: "POST", signal: ctrl.signal,
        headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ sender: { name: fromName, email: fromEmail }, to: [{ email: mail.to }],
          subject: mail.subject, htmlContent: mail.html, textContent: mail.text }),
      })
      : await fetchImpl("https://api.resend.com/emails", {
        method: "POST", signal: ctrl.signal,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [mail.to],
          subject: mail.subject, html: mail.html, text: mail.text }),
      });
    if (!res.ok) {
      // No se reenvía el cuerpo del proveedor al navegador: solo el estado, para el registro.
      console.error("mail provider error", provider, res.status, (await res.text()).slice(0, 300));
      return { ok: false, error: "provider_error", status: res.status };
    }
    const body = await res.json().catch(() => ({}));
    return { ok: true, id: body.messageId ?? body.id };
  } catch (e) {
    console.error("mail send failed", provider, String(e));
    return { ok: false, error: "network_error" };
  } finally {
    clearTimeout(timer);
  }
}
