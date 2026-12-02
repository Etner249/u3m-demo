// Pruebas de extremo a extremo de las Edge Functions del segundo factor (Deno).
// Ejecuta el código REAL de mfa-email-send, mfa-email-verify y download-url contra un Supabase
// simulado: la base es PostgreSQL en memoria (PGlite) con las migraciones REALES 0001–0004 y
// /auth/v1/user valida contra auth.sessions. Lo único simulado es la API del proveedor de correo:
// la prueba captura el correo, extrae el código del HTML y lo introduce como un usuario.
// Uso: deno run -A scripts/test-2fa-functions.ts
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const ROOT = new URL("..", import.meta.url).pathname;
const MIG = ROOT + "supabase/migrations/";

// ---------------------------------------------------------------- Base de datos
const src = await Deno.readTextFile(ROOT + "scripts/test-migrations.mjs");
const STUBS = src.slice(src.indexOf("const STUBS = `") + 15, src.indexOf("`;", src.indexOf("const STUBS = `")));
const db = new PGlite();
await db.exec(STUBS);
await db.exec((await Deno.readTextFile(MIG + "20261127000000_init.sql")).replace("create extension if not exists pgcrypto;", ""));
for (const f of ["20261127010000_admin_checkout.sql", "20261127020000_cms.sql", "20261202000000_email_2fa.sql"]) {
  await db.exec(await Deno.readTextFile(MIG + f));
}
const ADMIN = "00000000-0000-0000-0000-00000000000a", BUYER = "00000000-0000-0000-0000-00000000000b";
const S = { a: "20000000-0000-0000-0000-0000000000a1", b1: "20000000-0000-0000-0000-0000000000b1", b2: "20000000-0000-0000-0000-0000000000b2" };
await db.exec(`
  insert into auth.users (id, email) values ('${ADMIN}', 'admin@test.local'), ('${BUYER}', 'comprador@test.local');
  select public.bootstrap_first_admin('admin@test.local');
  insert into auth.sessions (id, user_id) values ('${S.a}', '${ADMIN}'), ('${S.b1}', '${BUYER}'), ('${S.b2}', '${BUYER}');
  update private.mfa_settings set enforced = true where id = 1;`);

// Token "firmado" de prueba: el Supabase simulado lo acepta solo si su sesión existe.
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tokenFor = (sub: string, sid: string, email: string) => `${b64({ alg: "HS256" })}.${b64({ sub, session_id: sid, email, role: "authenticated" })}.firma`;
const T = { admin: tokenFor(ADMIN, S.a, "admin@test.local"), b1: tokenFor(BUYER, S.b1, "comprador@test.local"), b2: tokenFor(BUYER, S.b2, "comprador@test.local") };
const claimsOf = (tok: string) => JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));

async function runAs<T>(role: string, claims: Record<string, unknown> | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${claims?.sub ?? ""}', false);
    select set_config('request.jwt.claims', '${JSON.stringify(claims ?? { role })}', false); set role ${role};`);
  try { return await fn(); } finally { await db.exec("reset role;"); }
}

// ---------------------------------------------------------------- Supabase y proveedor simulados
const mails: { to: string; subject: string; html: string; text: string }[] = [];
let mailMode: "ok" | "fail" = "ok";
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.host === "api.brevo.com") {
    if (mailMode === "fail") return reply(500, { message: "fallo simulado" });
    const b = await req.json();
    mails.push({ to: b.to[0].email, subject: b.subject, html: b.htmlContent, text: b.textContent });
    return reply(201, { messageId: "m-" + mails.length });
  }
  if (url.host !== "supabase.test") return realFetch(input, init);
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (url.pathname === "/auth/v1/user") {
    try {
      const c = claimsOf(bearer);
      const ok = (await db.query("select 1 from auth.sessions where id = $1 and user_id = $2", [c.session_id, c.sub])).rows.length;
      return ok ? reply(200, { id: c.sub, email: c.email, aud: "authenticated", role: "authenticated" }) : reply(401, { msg: "invalid" });
    } catch { return reply(401, { msg: "invalid" }); }
  }
  const m = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
  if (m) {
    const args = await req.json().catch(() => ({}));
    const names = Object.keys(args);
    const sql = `select public.${m[1]}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as r`;
    const isService = bearer === "service-key";
    try {
      const rows = await runAs(isService ? "service_role" : "authenticated", isService ? null : claimsOf(bearer),
        () => db.query(sql, names.map((n) => args[n])));
      return reply(200, (rows.rows[0] as { r: unknown }).r);
    } catch (e) { return reply(400, { message: String((e as Error).message) }); }
  }
  return reply(404, { message: "no simulado: " + url.pathname });
}) as typeof fetch;

// ---------------------------------------------------------------- Edge Functions reales
const handlers: Record<string, (r: Request) => Promise<Response>> = {};
const realServe = Deno.serve;
async function load(name: string) {
  (Deno as unknown as { serve: unknown }).serve = (h: (r: Request) => Promise<Response>) => { handlers[name] = h; return { finished: Promise.resolve() }; };
  await import(ROOT + `supabase/functions/${name}/index.ts?t=${name}`);
  (Deno as unknown as { serve: unknown }).serve = realServe;
}
function setEnv(withMail = true) {
  Deno.env.set("SUPABASE_URL", "http://supabase.test");
  Deno.env.set("SUPABASE_ANON_KEY", "anon-key");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  Deno.env.set("ALLOWED_ORIGINS", "https://etner249.github.io");
  Deno.env.set("MFA_CODE_PEPPER", "p".repeat(48));
  Deno.env.set("MAIL_PROVIDER", "brevo");
  Deno.env.set("MAIL_FROM_EMAIL", "no-reply@u3m.test");
  if (withMail) Deno.env.set("MAIL_API_KEY", "clave-de-prueba"); else Deno.env.delete("MAIL_API_KEY");
}
setEnv();
for (const f of ["mfa-email-send", "mfa-email-verify", "download-url"]) await load(f);

const call = async (fn: string, token: string | null, body: unknown = {}) => {
  const res = await handlers[fn](new Request(`http://edge/${fn}`, {
    method: "POST", body: JSON.stringify(body),
    headers: { origin: "https://etner249.github.io", "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  }));
  return { status: res.status, cors: res.headers.get("access-control-allow-origin"), body: await res.json().catch(() => ({})) };
};
const codeFromLastMail = () => mails.at(-1)!.html.match(/>(\d{6})<\/td>/)?.[1] ?? "";
const age = (user: string, secs: number) => db.exec(`update private.mfa_email_challenges set created_at = created_at - interval '${secs} seconds' where user_id = '${user}'`);
const mfaOk = (tok: string) => runAs("authenticated", claimsOf(tok), async () => (await db.query<{ ok: boolean }>("select public.mfa_ok() as ok")).rows[0].ok);

// ---------------------------------------------------------------- Pruebas
const results: [boolean, string, string][] = [];
const check = (name: string, ok: boolean, detail: unknown = "") => results.push([ok, name, typeof detail === "string" ? detail : JSON.stringify(detail)]);

// 12. Rutas protegidas sin segundo factor
let r = await call("download-url", T.b1, { file_id: "00000000-0000-0000-0000-000000000001" });
check("12. Ruta protegida (download-url) bloqueada sin segundo factor", r.status === 403 && r.body.code === "mfa_required", r);
check("12. Admin sin segundo factor no tiene rol admin", !(await runAs("authenticated", claimsOf(T.admin), async () => (await db.query<{ r: boolean }>("select public.has_role('admin') as r")).rows[0].r)));

// Sin sesión / token inválido
r = await call("mfa-email-send", null);
check("Sin sesión: 401", r.status === 401, r);
r = await call("mfa-email-send", tokenFor(BUYER, "20000000-0000-0000-0000-00000000dead", "comprador@test.local"));
check("Sesión inexistente: 401", r.status === 401, r);

// Proveedor sin configurar: no se crea código ni se simula envío
setEnv(false);
r = await call("mfa-email-send", T.b1);
const pending = (await db.query("select count(*)::int as n from private.mfa_email_challenges")).rows[0] as { n: number };
check("Sin proveedor de correo: 503 y ningún código creado", r.status === 503 && r.body.code === "email_not_configured" && pending.n === 0, r);
setEnv(true);

// 1–2. Credenciales correctas → envío del código
r = await call("mfa-email-send", T.b1);
const code1 = codeFromLastMail();
check("1. Tras la contraseña, se envía el código (200 sent)", r.status === 200 && r.body.status === "sent", r);
check("2. El correo llega al usuario con asunto «Tu código de seguridad de U3M»", mails.length === 1 && mails[0].to === "comprador@test.local" && mails[0].subject === "Tu código de seguridad de U3M", mails[0]?.subject);
check("2. El correo trae un código de 6 dígitos y la validez de 5 minutos", /^\d{6}$/.test(code1) && mails[0].html.includes("5 minutos") && mails[0].text.includes(code1));
check("La respuesta no incluye el código, solo el correo enmascarado", !JSON.stringify(r.body).includes(code1) && r.body.email_hint === "co•••••••@test.local", r.body);
check("CORS solo para el dominio de la tienda", r.cors === "https://etner249.github.io", r.cors ?? "");
const secs = (Date.parse(r.body.expires_at) - Date.now()) / 1000;
check("Caducidad informada ≈ 5 minutos", secs > 290 && secs <= 300, String(Math.round(secs)));

// 9. Protección contra solicitudes repetidas
r = await call("mfa-email-send", T.b1);
check("9. Reenvío inmediato bloqueado (429 cooldown)", r.status === 429 && r.body.status === "cooldown" && mails.length === 1, r);

// 4. Código incorrecto
r = await call("mfa-email-verify", T.b1, { code: code1 === "000000" ? "111111" : "000000" });
check("4. Código incorrecto rechazado (400, quedan 4)", r.status === 400 && r.body.status === "invalid" && r.body.attempts_left === 4, r);
r = await call("mfa-email-verify", T.b1, { code: "12ab56" });
check("Formato inválido rechazado sin gastar intentos", r.status === 400 && r.body.status === "invalid_format", r);

// 3. Verificación correcta
r = await call("mfa-email-verify", T.b1, { code: code1 });
check("3. Código correcto → sesión verificada", r.status === 200 && r.body.status === "verified" && await mfaOk(T.b1), r);

// 11. Cliente tras verificar: la ruta protegida ya no exige el segundo factor
r = await call("download-url", T.b1, { file_id: "00000000-0000-0000-0000-000000000001" });
check("11. Cliente verificado pasa el control de segundo factor (sin compra → 403 de licencia)", r.status === 403 && r.body.code !== "mfa_required" && /licencia/.test(r.body.error), r);

// 6. Código reutilizado
r = await call("mfa-email-verify", T.b2, { code: code1 });
check("6. El código usado no sirve en otra sesión (409)", r.status === 409 && r.body.status === "no_challenge" && !(await mfaOk(T.b2)), r);

// 7. Código nuevo invalida el anterior
await age(BUYER, 120);
r = await call("mfa-email-send", T.b2);
const codeOld = codeFromLastMail();
await age(BUYER, 120);
r = await call("mfa-email-send", T.b2);
const codeNew = codeFromLastMail();
check("7. Se puede pedir un código nuevo tras la espera", r.status === 200 && codeNew !== "" && mails.length === 3, r);
if (codeOld !== codeNew) {
  r = await call("mfa-email-verify", T.b2, { code: codeOld });
  check("7. El código anterior deja de valer", r.status === 400 && r.body.status === "invalid", r);
}
// 5. Código caducado
await db.exec(`update private.mfa_email_challenges set expires_at = now() - interval '1 second' where user_id = '${BUYER}' and consumed_at is null and invalidated_at is null`);
r = await call("mfa-email-verify", T.b2, { code: codeNew });
check("5. Código caducado rechazado (410)", r.status === 410 && r.body.status === "expired", r);

// 8. Límite de intentos
await age(BUYER, 120);
await call("mfa-email-send", T.b2);
const codeL = codeFromLastMail();
let last = r;
for (let i = 0; i < 5; i++) last = await call("mfa-email-verify", T.b2, { code: String((Number(codeL) + 1 + i) % 1_000_000).padStart(6, "0") });
check("8. Al 5.º intento fallido el código se bloquea (423)", last.status === 423 && last.body.status === "locked", last);
r = await call("mfa-email-verify", T.b2, { code: codeL });
check("8. Tras el bloqueo, ni el código correcto entra", r.status === 409 && !(await mfaOk(T.b2)), r);

// 9. Límite de códigos por ventana
let limited = r;
for (let i = 0; i < 6; i++) { await age(BUYER, 61); limited = await call("mfa-email-send", T.b2); if (limited.status === 429) break; }
check("9. Máximo de códigos por ventana de 15 minutos (429 rate_limited)", limited.status === 429 && limited.body.status === "rate_limited", limited);

// Fallo del proveedor: el código se anula y no se da por enviado
await db.exec(`delete from private.mfa_email_challenges where user_id = '${ADMIN}'`);
mailMode = "fail";
const before = mails.length;
r = await call("mfa-email-send", T.admin);
const failedRow = (await db.query(`select send_failed, invalidated_at is not null as inv from private.mfa_email_challenges where user_id = '${ADMIN}'`)).rows[0] as { send_failed: boolean; inv: boolean };
check("Si el proveedor falla: 502 y el código queda anulado", r.status === 502 && r.body.code === "email_failed" && failedRow?.send_failed && failedRow?.inv && mails.length === before, r);
mailMode = "ok";
r = await call("mfa-email-send", T.admin);
check("Tras un fallo de envío se puede reintentar sin esperar", r.status === 200 && r.body.status === "sent", r);

// 10. Admin tras verificar
r = await call("mfa-email-verify", T.admin, { code: codeFromLastMail() });
const adminOk = await runAs("authenticated", claimsOf(T.admin), async () => (await db.query<{ r: boolean }>("select public.has_role('admin') as r")).rows[0].r);
check("10. Admin verificado recupera el rol de administrador", r.status === 200 && adminOk === true, r);

// Ya verificado: no se envían más códigos
const n = mails.length;
r = await call("mfa-email-send", T.admin);
check("Sesión ya verificada: no se envía otro código", r.status === 200 && r.body.status === "verified" && mails.length === n, r);

// Base: el código nunca se guarda en claro
const leak = (await db.query(`select count(*)::int as n from private.mfa_email_challenges where code_hash like '%${codeL}%'`)).rows[0] as { n: number };
check("La base guarda solo HMAC (el código no aparece en claro)", leak.n === 0);

for (const [ok, name, d] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  — " + d}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} comprobaciones correctas`);
Deno.exit(failed ? 1 : 0);
