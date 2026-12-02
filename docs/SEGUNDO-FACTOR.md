# Segundo factor por correo (2FA) — U3M

Supabase Auth MFA solo ofrece **TOTP** y **teléfono** como segundo factor; el "código por correo" de
Supabase es un inicio de sesión sin contraseña, no un segundo factor. Por eso el segundo factor por correo
se implementa en el backend propio.

## Flujo
1. El usuario inicia sesión con correo y contraseña (Supabase Auth valida). La sesión queda **parcial**.
2. El navegador llama a `mfa-email-send`: la Edge Function genera un código de 6 dígitos con
   `crypto.getRandomValues`, guarda solo `HMAC-SHA256(MFA_CODE_PEPPER, usuario:sesión:código)` y lo envía
   por la API del proveedor de correo.
3. El usuario escribe el código; `mfa-email-verify` lo valida en la base (`public.mfa_verify_code`).
4. Si es correcto, la **sesión concreta** (`session_id` del JWT) queda verificada en
   `private.mfa_verified_sessions`. Al cerrar sesión deja de valer (se cruza con `auth.sessions`).

## Dónde se aplica la seguridad
- `public.mfa_ok()` es la fuente única de verdad.
- `public.has_role()` exige `mfa_ok()`: todas las políticas y funciones de administración quedan cubiertas.
- Políticas **RESTRICTIVE** `mfa_required` (no modifican las existentes) en: profiles, cart_items, favorites,
  orders, order_items, payments, issued_licenses, downloads, user_roles, product_files (archivos privados) y
  escritura de avatares en Storage.
- `create_order_from_cart`, `submit_yape_payment` y `user_can_download` se envuelven para exigirlo.
- Las Edge Functions que usan `requireUser` lo comprueban (`code: "mfa_required"`).
- La pantalla «Verifica tu identidad» es solo interfaz: aunque se salte, la base no entrega datos.

## Reglas del código (`private.mfa_settings`)
| Regla | Valor |
|---|---|
| Longitud | 6 dígitos |
| Caducidad | 300 s (5 min) |
| Usos | 1 (se marca consumido) |
| Intentos por código | 5 (al 5.º fallo se bloquea) |
| Espera para reenviar | 60 s |
| Máximo de códigos | 5 cada 15 min por usuario |
| Código nuevo | invalida todos los anteriores |

## Activación
Secretos de Edge Functions (Supabase → Edge Functions → Secrets):
- `MFA_CODE_PEPPER` — ya configurado (aleatorio, 48 bytes).
- `MAIL_PROVIDER` — `brevo` o `resend`.
- `MAIL_API_KEY` — clave de API del proveedor (no la contraseña SMTP).
- `MAIL_FROM_EMAIL` — remitente verificado en el proveedor.
- `MAIL_FROM_NAME` — opcional (por defecto «U3M · Urbano Beat Maker»).

Las Edge Functions no pueden usar SMTP (puertos 25/587 bloqueados), por eso el código sale por la API HTTPS
del mismo proveedor que se configure como SMTP de Supabase Auth.

Encender / apagar (SQL Editor):
```sql
update private.mfa_settings set enforced = true,  updated_at = now() where id = 1;  -- exigir a todos
update private.mfa_settings set enforced = false, updated_at = now() where id = 1;  -- apagar (emergencia)
```
No se debe encender sin el correo configurado: nadie podría completar el inicio de sesión.

## Pruebas
- `node scripts/test-migrations.mjs` — 88 comprobaciones (45 previas + 43 de 2FA) en PostgreSQL real.
- `deno run -A scripts/test-2fa-functions.ts` — 28 comprobaciones de las Edge Functions reales contra la base
  con las migraciones (solo la API del proveedor de correo está simulada).
