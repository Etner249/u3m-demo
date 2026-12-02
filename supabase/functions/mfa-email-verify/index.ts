// Segundo factor por correo · PASO 2: valida el código en el servidor.
// POST { code: "123456" } → { status: "verified" } o el motivo del rechazo.
// Intentos, caducidad, un solo uso e invalidación los aplica la base (public.mfa_verify_code).
import { adminClient, json, preflight, requireUser } from "../_shared/common.ts";
import { CODE_RE, codeHash, sessionIdFromJwt } from "../_shared/mfa.ts";

const PEPPER = Deno.env.get("MFA_CODE_PEPPER") ?? "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return json(req, { error: "Método no permitido" }, 405);

  const auth = await requireUser(req, { allowPendingMfa: true });
  if ("error" in auth) return auth.error;
  const sessionId = sessionIdFromJwt(auth.token);
  if (!sessionId) return json(req, { error: "Sesión no válida" }, 401);
  if (PEPPER.length < 32) {
    return json(req, { error: "La verificación aún no está configurada.", code: "email_not_configured" }, 503);
  }

  let body: { code?: unknown };
  try { body = await req.json(); } catch { return json(req, { error: "JSON no válido" }, 400); }
  const code = String(body.code ?? "").trim();
  if (!CODE_RE.test(code)) return json(req, { status: "invalid_format", error: "El código tiene 6 dígitos." }, 400);

  const { data: r, error } = await adminClient().rpc("mfa_verify_code", {
    p_user: auth.user.id, p_session: sessionId, p_code_hash: await codeHash(PEPPER, auth.user.id, sessionId, code),
  });
  if (error || !r) return json(req, { error: "No se pudo verificar el código" }, 500);

  switch (r.status) {
    case "verified":
      return json(req, { status: "verified" });
    case "invalid":
      return json(req, { status: "invalid", attempts_left: r.attempts_left, error: "Código incorrecto." }, 400);
    case "expired":
      return json(req, { status: "expired", error: "El código caducó. Pide uno nuevo." }, 410);
    case "locked":
      return json(req, { status: "locked", error: "Demasiados intentos. Pide un código nuevo." }, 423);
    case "no_challenge":
      return json(req, { status: "no_challenge", error: "No hay un código activo. Pide uno nuevo." }, 409);
    case "invalid_session":
      return json(req, { error: "Sesión no válida", code: "invalid_session" }, 401);
    default:
      return json(req, { error: "No se pudo verificar el código" }, 500);
  }
});
