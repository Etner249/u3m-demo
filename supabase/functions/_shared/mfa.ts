// Utilidades del segundo factor por correo. Sin dependencias: se prueban con Deno sin red.

export const CODE_RE = /^\d{6}$/;

// Código de 6 dígitos con el generador criptográfico del runtime, sin sesgo de módulo
// (se descartan los valores del final del rango que no completan un bloque de 1 000 000).
export function generateCode(): string {
  const LIMIT = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < LIMIT) return String(buf[0] % 1_000_000).padStart(6, "0");
  }
}

// HMAC-SHA256(secreto, usuario:sesión:código) en hexadecimal. El secreto (pimienta) solo vive
// en los secretos de la Edge Function: con la base de datos sola no se puede probar códigos.
export async function codeHash(pepper: string, userId: string, sessionId: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${userId}:${sessionId}:${code}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// session_id del JWT. Solo se llama después de que Supabase Auth validó el token (getUser).
export function sessionIdFromJwt(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const sid = JSON.parse(json).session_id;
    return typeof sid === "string" && /^[0-9a-f-]{36}$/i.test(sid) ? sid : null;
  } catch {
    return null;
  }
}

// Correo enmascarado para la pantalla ("et•••@gmail.com"), sin revelar la dirección completa.
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return "tu correo";
  const visible = user.slice(0, Math.min(2, Math.max(1, user.length - 1)));
  return `${visible}${"•".repeat(Math.max(3, user.length - visible.length))}@${domain}`;
}
