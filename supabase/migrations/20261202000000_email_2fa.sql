-- ===========================================================================
-- U3M · Segundo factor por correo (2FA) para TODOS los usuarios
--
-- Supabase Auth MFA solo ofrece TOTP y teléfono como segundo factor: el "código
-- por correo" nativo es un inicio de sesión sin contraseña, no un segundo factor.
-- Esta migración implementa el segundo factor en el backend:
--   · El código lo genera una Edge Function (aleatorio criptográfico) y aquí solo
--     se guarda su HMAC (con un secreto que vive en la Edge Function).
--   · La verificación queda ligada a la SESIÓN concreta de Supabase (session_id del
--     JWT) y deja de valer al cerrar sesión (se cruza con auth.sessions).
--   · public.mfa_ok() es la única fuente de verdad: has_role() la exige y las
--     tablas con datos personales tienen políticas RESTRICTIVE que también la exigen.
--   · Un interruptor (private.mfa_settings.enforced) permite preparar todo sin
--     bloquear a nadie hasta que el envío de correos esté configurado.
-- No modifica ni elimina políticas existentes: solo añade políticas restrictivas.
-- ===========================================================================

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Configuración (fila única)
-- ---------------------------------------------------------------------------
create table if not exists private.mfa_settings (
  id                      smallint primary key default 1 check (id = 1),
  enforced                boolean  not null default false,  -- ¡apagado hasta configurar el correo!
  code_ttl_seconds        integer  not null default 300 check (code_ttl_seconds between 60 and 900),
  max_attempts            integer  not null default 5   check (max_attempts between 1 and 10),
  resend_cooldown_seconds integer  not null default 60  check (resend_cooldown_seconds between 15 and 600),
  window_seconds          integer  not null default 900 check (window_seconds between 60 and 86400),
  max_codes_per_window    integer  not null default 5   check (max_codes_per_window between 1 and 50),
  updated_at              timestamptz not null default now()
);
insert into private.mfa_settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Desafíos (códigos emitidos) y sesiones verificadas
-- ---------------------------------------------------------------------------
create table if not exists private.mfa_email_challenges (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  session_id     uuid not null,
  code_hash      text not null check (code_hash ~ '^[a-f0-9]{64}$'),  -- HMAC-SHA256, nunca el código
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  attempts       integer not null default 0,
  consumed_at    timestamptz,
  invalidated_at timestamptz,
  send_failed    boolean not null default false
);
create index if not exists mfa_challenges_user_idx on private.mfa_email_challenges (user_id, created_at desc);
create index if not exists mfa_challenges_session_idx on private.mfa_email_challenges (session_id);

create table if not exists private.mfa_verified_sessions (
  session_id  uuid primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  verified_at timestamptz not null default now()
);
create index if not exists mfa_verified_user_idx on private.mfa_verified_sessions (user_id);

alter table private.mfa_settings          enable row level security;
alter table private.mfa_email_challenges  enable row level security;
alter table private.mfa_verified_sessions enable row level security;
-- Sin políticas: solo las funciones SECURITY DEFINER de abajo (propietario postgres) las leen/escriben.
revoke all on all tables in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- ¿La sesión actual completó el segundo factor?  (fuente única de verdad)
-- ---------------------------------------------------------------------------
create or replace function public.mfa_ok()
returns boolean
language sql stable security definer
set search_path = public, private, auth
as $$
  select case
    when not coalesce((select s.enforced from private.mfa_settings s where s.id = 1), false) then true
    when auth.uid() is null then false
    else exists (
      select 1
      from private.mfa_verified_sessions v
      join auth.sessions se on se.id = v.session_id and se.user_id = v.user_id
      where v.user_id = auth.uid()
        and v.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    )
  end
$$;
revoke all on function public.mfa_ok() from public;
grant execute on function public.mfa_ok() to anon, authenticated, service_role;

create or replace function public.require_mfa()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.mfa_ok() then
    raise exception 'Verificación en dos pasos pendiente' using errcode = '42501';
  end if;
end $$;
revoke all on function public.require_mfa() from public;
grant execute on function public.require_mfa() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- has_role exige el segundo factor: todas las políticas y funciones de
-- administración (require_admin, admin_*) quedan cubiertas sin tocarlas.
-- ---------------------------------------------------------------------------
create or replace function public.has_role(p_code text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.mfa_ok() and exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and r.code = p_code
  );
$$;

-- ---------------------------------------------------------------------------
-- Funciones de cliente SECURITY DEFINER (no pasan por RLS): se envuelven para
-- exigir el segundo factor. La original se conserva intacta con otro nombre.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public._create_order_from_cart_impl(text)') is null then
    alter function public.create_order_from_cart(text) rename to _create_order_from_cart_impl;
  end if;
  if to_regprocedure('public._submit_yape_payment_impl(uuid,text)') is null then
    alter function public.submit_yape_payment(uuid, text) rename to _submit_yape_payment_impl;
  end if;
  if to_regprocedure('public._user_can_download_impl(uuid)') is null then
    alter function public.user_can_download(uuid) rename to _user_can_download_impl;
  end if;
end $$;
revoke all on function public._create_order_from_cart_impl(text) from public, anon, authenticated;
revoke all on function public._submit_yape_payment_impl(uuid, text) from public, anon, authenticated;
revoke all on function public._user_can_download_impl(uuid) from public, anon, authenticated;

create or replace function public.create_order_from_cart(p_coupon text default null)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  perform public.require_mfa();
  return public._create_order_from_cart_impl(p_coupon);
end $$;

create or replace function public.submit_yape_payment(p_order uuid, p_operation_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_mfa();
  perform public._submit_yape_payment_impl(p_order, p_operation_code);
end $$;

create or replace function public.user_can_download(p_file uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.mfa_ok() and public._user_can_download_impl(p_file);
$$;

revoke all on function public.create_order_from_cart(text) from public, anon;
revoke all on function public.submit_yape_payment(uuid, text) from public, anon;
revoke all on function public.user_can_download(uuid) from public, anon;
grant execute on function public.create_order_from_cart(text) to authenticated, service_role;
grant execute on function public.submit_yape_payment(uuid, text) to authenticated, service_role;
grant execute on function public.user_can_download(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Políticas RESTRICTIVE (se suman con AND a las existentes, que no se tocan)
-- Solo afectan a usuarios autenticados; el catálogo público sigue igual.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','cart_items','favorites','orders','order_items','payments',
                           'issued_licenses','downloads','user_roles'] loop
    execute format('drop policy if exists mfa_required on public.%I', t);
    execute format('create policy mfa_required on public.%I as restrictive for all to authenticated
                    using (public.mfa_ok()) with check (public.mfa_ok())', t);
  end loop;
end $$;

-- Archivos: portadas públicas visibles siempre; archivos privados y escritura, solo verificados.
drop policy if exists mfa_required on public.product_files;
create policy mfa_required on public.product_files as restrictive for all to authenticated
  using (bucket = 'product-public' or public.mfa_ok()) with check (public.mfa_ok());

-- Storage: subir/cambiar/borrar el avatar exige sesión verificada (la lectura pública sigue igual).
drop policy if exists mfa_required_insert on storage.objects;
drop policy if exists mfa_required_update on storage.objects;
drop policy if exists mfa_required_delete on storage.objects;
create policy mfa_required_insert on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'avatars' or public.mfa_ok());
create policy mfa_required_update on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'avatars' or public.mfa_ok()) with check (bucket_id <> 'avatars' or public.mfa_ok());
create policy mfa_required_delete on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'avatars' or public.mfa_ok());

-- ---------------------------------------------------------------------------
-- Estado para el navegador (solo informativo: la seguridad la aplica mfa_ok)
-- ---------------------------------------------------------------------------
create or replace function public.mfa_status()
returns jsonb language plpgsql stable security definer set search_path = public, private, auth as $$
declare
  cfg private.mfa_settings;
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  ch  private.mfa_email_challenges;
  last_created timestamptz;
begin
  select * into cfg from private.mfa_settings where id = 1;
  if auth.uid() is null then
    return jsonb_build_object('enforced', coalesce(cfg.enforced, false), 'authenticated', false);
  end if;
  select * into ch from private.mfa_email_challenges
   where user_id = auth.uid() and session_id = sid and consumed_at is null
     and invalidated_at is null and not send_failed and expires_at > now()
   order by created_at desc limit 1;
  select max(created_at) into last_created from private.mfa_email_challenges
   where user_id = auth.uid() and not send_failed;
  return jsonb_build_object(
    'enforced', coalesce(cfg.enforced, false),
    'authenticated', true,
    'verified', public.mfa_ok(),
    'code_length', 6,
    'active_challenge', ch.id is not null,
    'expires_at', ch.expires_at,
    'attempts_left', case when ch.id is null then null else cfg.max_attempts - ch.attempts end,
    'resend_after', case when last_created is null then null
                         else last_created + make_interval(secs => cfg.resend_cooldown_seconds) end,
    'server_time', now()
  );
end $$;
revoke all on function public.mfa_status() from public;
grant execute on function public.mfa_status() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Emitir un código (solo Edge Function, con service_role)
-- ---------------------------------------------------------------------------
create or replace function public.mfa_issue_challenge(p_user uuid, p_session uuid, p_code_hash text)
returns jsonb language plpgsql volatile security definer set search_path = public, private, auth as $$
declare
  cfg private.mfa_settings;
  last_created timestamptz;
  recent int;
  oldest_recent timestamptz;
  new_id uuid;
  exp timestamptz;
begin
  if p_code_hash !~ '^[a-f0-9]{64}$' then raise exception 'hash inválido'; end if;
  -- La sesión debe existir y pertenecer al usuario.
  if not exists (select 1 from auth.sessions where id = p_session and user_id = p_user) then
    return jsonb_build_object('status', 'invalid_session');
  end if;
  perform pg_advisory_xact_lock(hashtext('mfa:' || p_user::text));
  select * into cfg from private.mfa_settings where id = 1;

  if exists (select 1 from private.mfa_verified_sessions where session_id = p_session and user_id = p_user) then
    return jsonb_build_object('status', 'verified');
  end if;

  select max(created_at) into last_created from private.mfa_email_challenges
   where user_id = p_user and not send_failed;
  if last_created is not null and last_created > now() - make_interval(secs => cfg.resend_cooldown_seconds) then
    return jsonb_build_object('status', 'cooldown',
      'retry_after', last_created + make_interval(secs => cfg.resend_cooldown_seconds));
  end if;

  select count(*), min(created_at) into recent, oldest_recent from private.mfa_email_challenges
   where user_id = p_user and created_at > now() - make_interval(secs => cfg.window_seconds);
  if recent >= cfg.max_codes_per_window then
    return jsonb_build_object('status', 'rate_limited',
      'retry_after', oldest_recent + make_interval(secs => cfg.window_seconds));
  end if;

  -- Un código nuevo invalida todos los anteriores del usuario.
  update private.mfa_email_challenges set invalidated_at = now()
   where user_id = p_user and consumed_at is null and invalidated_at is null;

  exp := now() + make_interval(secs => cfg.code_ttl_seconds);
  insert into private.mfa_email_challenges (user_id, session_id, code_hash, expires_at)
  values (p_user, p_session, p_code_hash, exp) returning id into new_id;

  -- Limpieza de registros viejos.
  delete from private.mfa_email_challenges where created_at < now() - interval '2 days';

  return jsonb_build_object('status', 'issued', 'challenge_id', new_id, 'expires_at', exp,
    'resend_after', now() + make_interval(secs => cfg.resend_cooldown_seconds),
    'ttl_seconds', cfg.code_ttl_seconds);
end $$;

-- Si el correo no se pudo enviar, el código se anula (nunca se da por enviado).
create or replace function public.mfa_mark_send_failed(p_challenge uuid)
returns void language sql volatile security definer set search_path = private as $$
  update private.mfa_email_challenges set send_failed = true, invalidated_at = now() where id = p_challenge;
$$;

-- ---------------------------------------------------------------------------
-- Verificar un código (solo Edge Function, con service_role)
-- ---------------------------------------------------------------------------
create or replace function public.mfa_verify_code(p_user uuid, p_session uuid, p_code_hash text)
returns jsonb language plpgsql volatile security definer set search_path = public, private, auth as $$
declare
  cfg private.mfa_settings;
  ch  private.mfa_email_challenges;
begin
  if p_code_hash !~ '^[a-f0-9]{64}$' then raise exception 'hash inválido'; end if;
  if not exists (select 1 from auth.sessions where id = p_session and user_id = p_user) then
    return jsonb_build_object('status', 'invalid_session');
  end if;
  select * into cfg from private.mfa_settings where id = 1;
  if exists (select 1 from private.mfa_verified_sessions where session_id = p_session and user_id = p_user) then
    return jsonb_build_object('status', 'verified');
  end if;

  select * into ch from private.mfa_email_challenges
   where user_id = p_user and session_id = p_session and consumed_at is null
     and invalidated_at is null and not send_failed
   order by created_at desc limit 1
   for update;
  if ch.id is null then
    return jsonb_build_object('status', 'no_challenge');
  end if;
  if ch.expires_at <= now() then
    update private.mfa_email_challenges set invalidated_at = now() where id = ch.id;
    return jsonb_build_object('status', 'expired');
  end if;
  if ch.attempts >= cfg.max_attempts then
    update private.mfa_email_challenges set invalidated_at = now() where id = ch.id;
    return jsonb_build_object('status', 'locked');
  end if;

  if ch.code_hash = p_code_hash then
    update private.mfa_email_challenges set consumed_at = now(), attempts = attempts + 1 where id = ch.id;
    insert into private.mfa_verified_sessions (session_id, user_id) values (p_session, p_user)
      on conflict (session_id) do nothing;
    delete from private.mfa_verified_sessions where verified_at < now() - interval '60 days';
    return jsonb_build_object('status', 'verified');
  end if;

  update private.mfa_email_challenges set attempts = attempts + 1 where id = ch.id;
  if ch.attempts + 1 >= cfg.max_attempts then
    update private.mfa_email_challenges set invalidated_at = now() where id = ch.id;
    return jsonb_build_object('status', 'locked');
  end if;
  return jsonb_build_object('status', 'invalid', 'attempts_left', cfg.max_attempts - (ch.attempts + 1));
end $$;

revoke all on function public.mfa_issue_challenge(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.mfa_mark_send_failed(uuid) from public, anon, authenticated;
revoke all on function public.mfa_verify_code(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.mfa_issue_challenge(uuid, uuid, text) to service_role;
grant execute on function public.mfa_mark_send_failed(uuid) to service_role;
grant execute on function public.mfa_verify_code(uuid, uuid, text) to service_role;
