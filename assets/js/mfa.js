// Segundo factor por correo: estado y pantalla «Verifica tu identidad» (tienda y panel).
// La seguridad NO está aquí: el código se genera, envía y valida en las Edge Functions
// mfa-email-send / mfa-email-verify, y la base (public.mfa_ok) decide qué puede hacer la sesión.
import { sb, esc } from "./supabase.js";

export async function mfaStatus() {
  const { data, error } = await sb.rpc("mfa_status");
  if (error || !data) return { enforced: false, unavailable: true };
  return { ...data, clientOffset: data.server_time ? Date.parse(data.server_time) - Date.now() : 0 };
}

// Sesión iniciada con contraseña pero sin el segundo factor completado.
export const needsMfa = (st) => !!(st && st.enforced && st.authenticated && !st.verified);

async function callFn(name, body = {}) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (!error) return { ok: true, ...data };
  let info = {};
  try { info = await error.context.json(); } catch { /* sin cuerpo JSON */ }
  return { ok: false, httpStatus: error.context?.status ?? 0, ...info };
}

const fmt = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// Monta la pantalla en `box`. onVerified() se llama cuando el servidor confirma el código;
// onCancel() vuelve al inicio de sesión (cierra la sesión parcial).
export function mountMfa(box, { email = "", status = null, onVerified, onCancel }) {
  let expiresAt = 0, resendAt = 0, busy = false, offset = status?.clientOffset ?? 0, timer = null;
  const now = () => Date.now() + offset;

  box.innerHTML = `<div class="mfa">
    <span class="mfa-ico" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m3 7 9 6 9-6"/></svg></span>
    <h2 class="mfa-title" id="mfaTitle">Verifica tu identidad</h2>
    <p class="mfa-text">Hemos enviado un código de seguridad a tu dirección de correo electrónico. Introduce el código para continuar.</p>
    <p class="mfa-email" data-email>${email ? esc(email) : ""}</p>
    <form class="mfa-form" novalidate>
      <div class="mfa-digits" role="group" aria-label="Código de seguridad de 6 dígitos">
        ${Array.from({ length: 6 }, (_, i) => `<input class="mfa-digit" inputmode="numeric" pattern="[0-9]*" maxlength="1" aria-label="Dígito ${i + 1}" ${i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"'}>`).join("")}
      </div>
      <p class="mfa-timer" data-timer aria-live="off">Enviando código…</p>
      <p class="mfa-msg" data-msg role="status" aria-live="polite"></p>
      <button class="mfa-submit" type="submit" disabled>Verificar y continuar</button>
    </form>
    <div class="mfa-links">
      <button type="button" class="mfa-link" data-resend disabled>Reenviar código</button>
      <button type="button" class="mfa-link mfa-back" data-back>← Volver al inicio de sesión</button>
    </div></div>`;

  const $ = (s) => box.querySelector(s);
  const digits = [...box.querySelectorAll(".mfa-digit")];
  const form = $(".mfa-form"), submit = $(".mfa-submit"), resendBtn = $("[data-resend]");
  const msg = (text, kind = "") => { const el = $("[data-msg]"); el.textContent = text; el.dataset.kind = kind; };
  const value = () => digits.map((d) => d.value).join("");
  const clearDigits = () => { digits.forEach((d) => { d.value = ""; }); digits[0].focus(); submit.disabled = true; };

  function tick() {
    if (!box.isConnected) { clearInterval(timer); return; }
    const t = $("[data-timer]");
    const left = expiresAt - now();
    if (expiresAt && left > 0) { t.textContent = `El código caduca en ${fmt(left)}`; t.dataset.kind = left < 60000 ? "warn" : ""; }
    else if (expiresAt) { t.textContent = "El código caducó. Pide uno nuevo."; t.dataset.kind = "warn"; }
    const wait = resendAt - now();
    resendBtn.disabled = busy || wait > 0;
    resendBtn.textContent = wait > 0 ? `Reenviar código (${fmt(wait)})` : "Reenviar código";
  }

  async function send(isResend) {
    busy = true; tick();
    msg(isResend ? "Enviando un código nuevo…" : "");
    const r = await callFn("mfa-email-send");
    busy = false;
    if (r.ok && r.status === "verified") return onVerified();
    if (r.ok && r.status === "sent") {
      expiresAt = Date.parse(r.expires_at); resendAt = Date.parse(r.resend_after); offset = 0;
      if (r.email_hint) $("[data-email]").textContent = r.email_hint;
      msg(isResend ? "Te enviamos un código nuevo. El anterior ya no es válido." : "", "ok");
      clearDigits();
    } else if (r.status === "cooldown" || r.status === "rate_limited") {
      resendAt = Date.parse(r.retry_after) || now() + 60000;
      msg(r.error || "Espera un momento antes de pedir otro código.", "warn");
    } else if (r.code === "email_not_configured") {
      $("[data-timer]").textContent = "";
      msg("El envío de códigos de seguridad no está disponible en este momento. Inténtalo más tarde.", "error");
    } else {
      msg(r.error || "No se pudo enviar el código. Inténtalo de nuevo.", "error");
    }
    tick();
  }

  digits.forEach((input, i) => {
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "").slice(-1);
      if (input.value && i < 5) digits[i + 1].focus();
      submit.disabled = value().length !== 6;
      if (value().length === 6) form.requestSubmit();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !input.value && i > 0) { digits[i - 1].focus(); digits[i - 1].value = ""; }
      if (e.key === "ArrowLeft" && i > 0) digits[i - 1].focus();
      if (e.key === "ArrowRight" && i < 5) digits[i + 1].focus();
    });
    input.addEventListener("paste", (e) => {
      const text = (e.clipboardData?.getData("text") ?? "").replace(/\D/g, "").slice(0, 6);
      if (!text) return;
      e.preventDefault();
      text.split("").forEach((c, j) => { if (digits[j]) digits[j].value = c; });
      digits[Math.min(text.length, 5)].focus();
      submit.disabled = value().length !== 6;
      if (text.length === 6) form.requestSubmit();
    });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy || value().length !== 6) return;
    busy = true; submit.disabled = true; submit.textContent = "Verificando…"; tick();
    const r = await callFn("mfa-email-verify", { code: value() });
    busy = false; submit.textContent = "Verificar y continuar";
    if (r.ok && r.status === "verified") { clearInterval(timer); msg("Identidad verificada.", "ok"); return onVerified(); }
    box.querySelector(".mfa-digits").classList.remove("shake"); void box.offsetWidth;
    box.querySelector(".mfa-digits").classList.add("shake");
    if (r.status === "invalid") msg(`Código incorrecto. Te quedan ${r.attempts_left} ${r.attempts_left === 1 ? "intento" : "intentos"}.`, "error");
    else if (r.status === "expired") { expiresAt = 1; msg("El código caducó. Pide uno nuevo.", "error"); }
    else if (r.status === "locked") { expiresAt = 1; msg("Demasiados intentos. Pide un código nuevo.", "error"); }
    else if (r.status === "no_challenge") { expiresAt = 1; msg("No hay un código activo. Pide uno nuevo.", "error"); }
    else msg(r.error || "No se pudo verificar el código.", "error");
    clearDigits(); tick();
  });

  resendBtn.addEventListener("click", () => send(true));
  $("[data-back]").addEventListener("click", () => { clearInterval(timer); onCancel(); });

  timer = setInterval(tick, 1000);
  // Si ya hay un código vigente para esta sesión (p. ej. recargó la página), no se envía otro.
  if (status?.active_challenge && status.expires_at) {
    expiresAt = Date.parse(status.expires_at); resendAt = Date.parse(status.resend_after) || 0;
    msg("Ya te enviamos un código. Revisa tu correo.", "ok");
    tick(); digits[0].focus();
  } else {
    send(false);
  }
  return () => clearInterval(timer);
}
