// Segundo factor por correo · PASO 1: genera y envía el código de 6 dígitos.
// POST (con la sesión de Supabase recién iniciada con contraseña) → { status, expires_at, resend_after, email_hint }
// El código se genera aquí (criptográfico), en la base solo se guarda su HMAC, y se envía por la API
// del proveedor de correo. Si el correo no sale, el código se anula: nunca se da por enviado.
import { adminClient, json, preflight, requireUser } from "../_shared/common.ts";
import { codeHash, generateCode, maskEmail, sessionIdFromJwt } from "../_shared/mfa.ts";
import { mailerConfigured, sendMail } from "../_shared/mailer.ts";
import { MFA_EMAIL_SUBJECT, renderMfaEmail } from "../_shared/mfa-email.ts";

const PEPPER = Deno.env.get("MFA_CODE_PEPPER") ?? "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return json(req, { error: "Método no permitido" }, 405);

  const auth = await requireUser(req, { allowPendingMfa: true });
  if ("error" in auth) return auth.error;
  const sessionId = sessionIdFromJwt(auth.token);
  const email = auth.user.email;
  if (!sessionId || !email) return json(req, { error: "Sesión no válida" }, 401);

  if (PEPPER.length < 32 || !mailerConfigured()) {
    return json(req, { error: "El envío de códigos de seguridad aún no está configurado.", code: "email_not_configured" }, 503);
  }

  const code = generateCode();
  const admin = adminClient();
  const { data: r, error } = await admin.rpc("mfa_issue_challenge", {
    p_user: auth.user.id, p_session: sessionId, p_code_hash: await codeHash(PEPPER, auth.user.id, sessionId, code),
  });
  if (error || !r) return json(req, { error: "No se pudo generar el código" }, 500);

  switch (r.status) {
    case "verified":
      return json(req, { status: "verified" });
    case "invalid_session":
      return json(req, { error: "Sesión no válida", code: "invalid_session" }, 401);
    case "cooldown":
      return json(req, { status: "cooldown", retry_after: r.retry_after, error: "Espera un momento antes de pedir otro código." }, 429);
    case "rate_limited":
      return json(req, { status: "rate_limited", retry_after: r.retry_after, error: "Has pedido demasiados códigos. Inténtalo más tarde." }, 429);
    case "issued":
      break;
    default:
      return json(req, { error: "No se pudo generar el código" }, 500);
  }

  const minutes = Math.round((r.ttl_seconds ?? 300) / 60);
  const { html, text } = renderMfaEmail(code, minutes);
  const sent = await sendMail({ to: email, subject: MFA_EMAIL_SUBJECT, html, text });
  if (!sent.ok) {
    await admin.rpc("mfa_mark_send_failed", { p_challenge: r.challenge_id });
    return json(req, { error: "No se pudo enviar el correo con el código. Inténtalo de nuevo.", code: "email_failed" }, 502);
  }
  return json(req, { status: "sent", expires_at: r.expires_at, resend_after: r.resend_after, email_hint: maskEmail(email) });
});
