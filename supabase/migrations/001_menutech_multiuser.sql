-- MenutechIA: usuarios, roles y cuentas de OpenHands.
--
-- Este script SOLO crea objetos con prefijo mt_ y funciones mt_*.
-- No modifica, renombra ni borra tablas existentes del proyecto.
--
-- Ejecutar una vez en el SQL Editor de Supabase.
-- Después, crear las cuentas de Authentication y ejecutar supabase/seed.example.sql.

create schema if not exists vault;
create extension if not exists supabase_vault;

-- ---------------------------------------------------------------------------
-- Perfiles
-- ---------------------------------------------------------------------------
create table if not exists public.mt_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  role text not null default 'dev' check (role in ('superadmin', 'admin', 'dev')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Cuentas de OpenHands. La clave real vive en Vault, no en esta tabla.
-- ---------------------------------------------------------------------------
create table if not exists public.mt_openhands_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  owner_id uuid not null references public.mt_profiles (id) on delete cascade,
  base_url text not null default 'https://app.all-hands.dev'
    check (base_url in ('https://app.all-hands.dev', 'https://app.all-hands.dev/')),
  vault_secret_name text not null unique,
  github_login text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Espejo de conversaciones y mensajes para que los admins puedan ver a los
-- devs sin recibir sus claves de OpenHands. Los devs escriben su propio
-- espejo; los admins solo leen.
-- ---------------------------------------------------------------------------
create table if not exists public.mt_conversations (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.mt_openhands_accounts (id) on delete cascade,
  oh_conversation_id text not null,
  title text,
  execution_status text,
  selected_repository text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (account_id, oh_conversation_id)
);

create table if not exists public.mt_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.mt_conversations (id) on delete cascade,
  oh_event_id text not null,
  role text not null check (role in ('user', 'assistant')),
  body text not null,
  created_at timestamptz not null default now(),
  unique (conversation_id, oh_event_id)
);

create index if not exists mt_conversations_account_idx
  on public.mt_conversations (account_id, updated_at desc);

create index if not exists mt_messages_conversation_idx
  on public.mt_messages (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Helpers de autorización (security definer para no recursar en RLS)
-- ---------------------------------------------------------------------------
create or replace function public.mt_current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.role from public.mt_profiles p where p.id = auth.uid()
$$;

create or replace function public.mt_is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.mt_current_role() = 'superadmin', false)
$$;

create or replace function public.mt_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.mt_current_role() = 'admin', false)
$$;

create or replace function public.mt_can_view_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mt_openhands_accounts a
    join public.mt_profiles p on p.id = a.owner_id
    where a.id = p_account_id
      and (
        public.mt_is_superadmin()
        or a.owner_id = auth.uid()
        or (public.mt_is_admin() and p.role = 'dev')
      )
  )
$$;

create or replace function public.mt_can_use_account(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mt_openhands_accounts a
    where a.id = p_account_id
      and (public.mt_is_superadmin() or a.owner_id = auth.uid())
  )
$$;

create or replace function public.mt_can_view_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mt_conversations c
    where c.id = p_conversation_id
      and public.mt_can_view_account(c.account_id)
  )
$$;

create or replace function public.mt_can_use_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mt_conversations c
    where c.id = p_conversation_id
      and public.mt_can_use_account(c.account_id)
  )
$$;

-- ---------------------------------------------------------------------------
-- Clave de OpenHands desde Vault.
-- Un dev solo puede leer la clave de su cuenta. Un admin no puede leer
-- ninguna clave. El superadmin puede leer todas.
-- ---------------------------------------------------------------------------
create or replace function public.mt_account_key(p_account_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, vault
as $$
declare
  v_name text;
  v_secret text;
begin
  if not public.mt_can_use_account(p_account_id) then
    raise exception 'No autorizado para usar esta cuenta.' using errcode = '42501';
  end if;

  select a.vault_secret_name into v_name
  from public.mt_openhands_accounts a
  where a.id = p_account_id and a.is_active;

  if v_name is null then
    raise exception 'La cuenta no existe o está inactiva.' using errcode = 'P0002';
  end if;

  select d.decrypted_secret into v_secret
  from vault.decrypted_secrets d
  where d.name = v_name;

  if v_secret is null then
    raise exception 'La cuenta no tiene clave de OpenHands configurada.' using errcode = 'P0002';
  end if;

  return v_secret;
end;
$$;

-- ---------------------------------------------------------------------------
-- Guardar/actualizar la clave de una cuenta en Vault. Solo superadmin.
-- ---------------------------------------------------------------------------
create or replace function public.mt_set_secret(p_name text, p_secret text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_id uuid;
begin
  if not public.mt_is_superadmin() then
    raise exception 'Solo el superadmin puede cambiar claves.' using errcode = '42501';
  end if;

  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nombre de secreto inválido.';
  end if;

  if p_secret is null or length(trim(p_secret)) = 0 then
    raise exception 'La clave no puede estar vacía.';
  end if;

  select s.id into v_id from vault.secrets s where s.name = p_name;

  if v_id is null then
    perform vault.create_secret(trim(p_secret), p_name, 'OpenHands API key');
  else
    perform vault.update_secret(v_id, trim(p_secret), p_name, 'OpenHands API key');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.mt_profiles enable row level security;
alter table public.mt_openhands_accounts enable row level security;
alter table public.mt_conversations enable row level security;
alter table public.mt_messages enable row level security;

drop policy if exists mt_profiles_select on public.mt_profiles;
create policy mt_profiles_select on public.mt_profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.mt_is_superadmin()
    or (public.mt_is_admin() and role = 'dev')
  );

drop policy if exists mt_profiles_insert on public.mt_profiles;
create policy mt_profiles_insert on public.mt_profiles
  for insert to authenticated
  with check (id = auth.uid() and role = 'dev');

drop policy if exists mt_profiles_update on public.mt_profiles;
create policy mt_profiles_update on public.mt_profiles
  for update to authenticated
  using (public.mt_is_superadmin())
  with check (public.mt_is_superadmin());

drop policy if exists mt_accounts_select on public.mt_openhands_accounts;
create policy mt_accounts_select on public.mt_openhands_accounts
  for select to authenticated
  using (public.mt_can_view_account(id));

drop policy if exists mt_accounts_insert on public.mt_openhands_accounts;
create policy mt_accounts_insert on public.mt_openhands_accounts
  for insert to authenticated
  with check (public.mt_is_superadmin());

drop policy if exists mt_accounts_update on public.mt_openhands_accounts;
create policy mt_accounts_update on public.mt_openhands_accounts
  for update to authenticated
  using (public.mt_is_superadmin())
  with check (public.mt_is_superadmin());

drop policy if exists mt_accounts_delete on public.mt_openhands_accounts;
create policy mt_accounts_delete on public.mt_openhands_accounts
  for delete to authenticated
  using (public.mt_is_superadmin());

drop policy if exists mt_conversations_select on public.mt_conversations;
create policy mt_conversations_select on public.mt_conversations
  for select to authenticated
  using (public.mt_can_view_account(account_id));

drop policy if exists mt_conversations_insert on public.mt_conversations;
create policy mt_conversations_insert on public.mt_conversations
  for insert to authenticated
  with check (public.mt_can_use_account(account_id));

drop policy if exists mt_conversations_update on public.mt_conversations;
create policy mt_conversations_update on public.mt_conversations
  for update to authenticated
  using (public.mt_can_use_account(account_id))
  with check (public.mt_can_use_account(account_id));

drop policy if exists mt_conversations_delete on public.mt_conversations;
create policy mt_conversations_delete on public.mt_conversations
  for delete to authenticated
  using (public.mt_is_superadmin());

drop policy if exists mt_messages_select on public.mt_messages;
create policy mt_messages_select on public.mt_messages
  for select to authenticated
  using (public.mt_can_view_conversation(conversation_id));

drop policy if exists mt_messages_insert on public.mt_messages;
create policy mt_messages_insert on public.mt_messages
  for insert to authenticated
  with check (public.mt_can_use_conversation(conversation_id));

drop policy if exists mt_messages_update on public.mt_messages;
create policy mt_messages_update on public.mt_messages
  for update to authenticated
  using (public.mt_can_use_conversation(conversation_id))
  with check (public.mt_can_use_conversation(conversation_id));

drop policy if exists mt_messages_delete on public.mt_messages;
create policy mt_messages_delete on public.mt_messages
  for delete to authenticated
  using (public.mt_is_superadmin());

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on table public.mt_profiles from anon;
revoke all on table public.mt_openhands_accounts from anon;
revoke all on table public.mt_conversations from anon;
revoke all on table public.mt_messages from anon;

grant select, insert, update on table public.mt_profiles to authenticated;
grant select, insert, update, delete on table public.mt_openhands_accounts to authenticated;
grant select, insert, update, delete on table public.mt_conversations to authenticated;
grant select, insert, update, delete on table public.mt_messages to authenticated;

revoke all on function public.mt_current_role() from public, anon;
revoke all on function public.mt_is_superadmin() from public, anon;
revoke all on function public.mt_is_admin() from public, anon;
revoke all on function public.mt_can_view_account(uuid) from public, anon;
revoke all on function public.mt_can_use_account(uuid) from public, anon;
revoke all on function public.mt_can_view_conversation(uuid) from public, anon;
revoke all on function public.mt_can_use_conversation(uuid) from public, anon;
revoke all on function public.mt_account_key(uuid) from public, anon;
revoke all on function public.mt_set_secret(text, text) from public, anon;

grant execute on function public.mt_current_role() to authenticated;
grant execute on function public.mt_is_superadmin() to authenticated;
grant execute on function public.mt_is_admin() to authenticated;
grant execute on function public.mt_can_view_account(uuid) to authenticated;
grant execute on function public.mt_can_use_account(uuid) to authenticated;
grant execute on function public.mt_can_view_conversation(uuid) to authenticated;
grant execute on function public.mt_can_use_conversation(uuid) to authenticated;
grant execute on function public.mt_account_key(uuid) to authenticated;
grant execute on function public.mt_set_secret(text, text) to authenticated;
