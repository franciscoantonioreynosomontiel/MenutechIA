-- ===========================================================================
-- MenutechIA · esquema completo para Supabase
-- Pega TODO este archivo en: Supabase → SQL Editor → New query → Run.
-- Es idempotente: puedes volver a ejecutarlo sin perder datos.
-- ===========================================================================

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text,
  role text not null default 'developer' check (role in ('admin', 'developer')),
  active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists profiles_email_lower_key
  on public.profiles (lower(email));

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Crea el perfil automáticamente al registrar un usuario en Supabase Auth.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- github_connections (una fila por instalación de la GitHub App)
-- ---------------------------------------------------------------------------
create table if not exists public.github_connections (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'github_app' check (provider in ('github_app')),
  installation_id bigint not null unique,
  account_id bigint,
  account_login text not null,
  account_type text not null check (account_type in ('User', 'Organization')),
  avatar_url text,
  repository_selection text not null default 'selected'
    check (repository_selection in ('all', 'selected')),
  permissions jsonb not null default '{}'::jsonb,
  connection_status text not null default 'active'
    check (connection_status in ('active', 'suspended', 'deleted', 'pending')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists github_connections_set_updated_at on public.github_connections;
create trigger github_connections_set_updated_at
  before update on public.github_connections
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- repositories
-- ---------------------------------------------------------------------------
create table if not exists public.repositories (
  id uuid primary key default gen_random_uuid(),
  github_connection_id uuid not null
    references public.github_connections (id) on delete cascade,
  github_repository_id bigint not null unique,
  owner text not null,
  name text not null,
  full_name text not null,
  default_branch text not null default 'main',
  private boolean not null default true,
  html_url text,
  clone_url text,
  pages_url text,
  pages_status text not null default 'unknown'
    check (pages_status in ('unknown', 'building', 'built', 'errored', 'disabled')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists repositories_full_name_lower_key
  on public.repositories (lower(full_name));
create index if not exists repositories_connection_idx
  on public.repositories (github_connection_id);

drop trigger if exists repositories_set_updated_at on public.repositories;
create trigger repositories_set_updated_at
  before update on public.repositories
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- developer_assignments (un repositorio activo por developer)
-- ---------------------------------------------------------------------------
create table if not exists public.developer_assignments (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  assigned_by uuid references public.profiles (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create unique index if not exists developer_assignments_active_developer_key
  on public.developer_assignments (developer_id) where active;
create index if not exists developer_assignments_repository_idx
  on public.developer_assignments (repository_id);

-- ---------------------------------------------------------------------------
-- conversations
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete restrict,
  openhands_conversation_id text,
  title text not null default 'Nueva conversación',
  status text not null default 'idle'
    check (status in (
      'idle', 'queued', 'preparing', 'running', 'completed', 'failed', 'cancelled'
    )),
  status_detail text,
  branch_name text,
  last_prompt text,
  runner_token uuid not null default gen_random_uuid(),
  runner_started_at timestamptz,
  runner_finished_at timestamptz,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists conversations_developer_idx
  on public.conversations (developer_id, created_at desc);
create index if not exists conversations_status_idx
  on public.conversations (status);

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();

-- El repositorio de una conversación SIEMPRE es el asignado al developer.
create or replace function public.enforce_conversation_repository()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  assigned uuid;
begin
  select a.repository_id into assigned
    from public.developer_assignments a
   where a.developer_id = new.developer_id and a.active
   limit 1;

  if assigned is null then
    raise exception 'El developer no tiene un repositorio asignado'
      using errcode = 'check_violation';
  end if;

  new.repository_id := assigned;
  return new;
end;
$$;

drop trigger if exists conversations_force_repository on public.conversations;
create trigger conversations_force_repository
  before insert on public.conversations
  for each row execute function public.enforce_conversation_repository();

-- ---------------------------------------------------------------------------
-- pull_requests
-- ---------------------------------------------------------------------------
create table if not exists public.pull_requests (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete set null,
  github_pr_number integer,
  github_pr_url text,
  title text not null,
  body text,
  summary text,
  branch_name text not null,
  base_branch text not null,
  status text not null default 'open'
    check (status in ('open', 'draft', 'merged', 'closed')),
  files_changed jsonb not null default '[]'::jsonb,
  additions integer,
  deletions integer,
  merged_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists pull_requests_repository_number_key
  on public.pull_requests (repository_id, github_pr_number)
  where github_pr_number is not null;
create index if not exists pull_requests_developer_idx
  on public.pull_requests (developer_id, created_at desc);

drop trigger if exists pull_requests_set_updated_at on public.pull_requests;
create trigger pull_requests_set_updated_at
  before update on public.pull_requests
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- agent_events (transcripción normalizada del agente)
-- ---------------------------------------------------------------------------
create table if not exists public.agent_events (
  id bigint generated always as identity primary key,
  conversation_id uuid not null
    references public.conversations (id) on delete cascade,
  openhands_event_id text,
  kind text not null,
  source text,
  role text,
  tool_name text,
  content text,
  status text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists agent_events_conversation_event_key
  on public.agent_events (conversation_id, openhands_event_id)
  where openhands_event_id is not null;
create index if not exists agent_events_conversation_idx
  on public.agent_events (conversation_id, id);

-- ---------------------------------------------------------------------------
-- platform_settings (configuración no secreta)
-- ---------------------------------------------------------------------------
create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists platform_settings_set_updated_at on public.platform_settings;
create trigger platform_settings_set_updated_at
  before update on public.platform_settings
  for each row execute function public.set_updated_at();

insert into public.platform_settings (key, value) values
  ('platform_name', '"MenutechIA"'::jsonb),
  ('platform_accent', '"#f97316"'::jsonb),
  ('platform_logo_url', '""'::jsonb),
  ('llm_provider', '"openai"'::jsonb),
  ('llm_model', '"gpt-4.1"'::jsonb),
  ('max_iterations', '80'::jsonb),
  ('pr_branch_prefix', '"openhands"'::jsonb),
  ('auto_create_pull_request', 'true'::jsonb),
  ('agent_timeout_seconds', '2700'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_created_idx
  on public.audit_log (created_at desc);

-- ===========================================================================
-- Row Level Security
-- ===========================================================================
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role = 'admin' and p.active
  );
$$;

alter table public.profiles enable row level security;
alter table public.github_connections enable row level security;
alter table public.repositories enable row level security;
alter table public.developer_assignments enable row level security;
alter table public.conversations enable row level security;
alter table public.pull_requests enable row level security;
alter table public.agent_events enable row level security;
alter table public.platform_settings enable row level security;
alter table public.audit_log enable row level security;

-- profiles ------------------------------------------------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid() and active)
  with check (id = auth.uid());

-- Un developer no puede cambiarse el rol ni reactivarse a sí mismo.
create or replace function public.guard_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    new.role := old.role;
    new.active := old.active;
    new.email := old.email;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_columns on public.profiles;
create trigger profiles_guard_columns
  before update on public.profiles
  for each row execute function public.guard_profile_columns();

drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all on public.profiles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- github_connections --------------------------------------------------------
drop policy if exists connections_admin on public.github_connections;
create policy connections_admin on public.github_connections
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- repositories --------------------------------------------------------------
drop policy if exists repositories_select on public.repositories;
create policy repositories_select on public.repositories
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.developer_assignments a
       where a.repository_id = repositories.id
         and a.developer_id = auth.uid()
         and a.active
    )
  );

drop policy if exists repositories_admin_write on public.repositories;
create policy repositories_admin_write on public.repositories
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- developer_assignments -----------------------------------------------------
drop policy if exists assignments_select on public.developer_assignments;
create policy assignments_select on public.developer_assignments
  for select to authenticated
  using (developer_id = auth.uid() or public.is_admin());

drop policy if exists assignments_admin_write on public.developer_assignments;
create policy assignments_admin_write on public.developer_assignments
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- conversations -------------------------------------------------------------
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations
  for select to authenticated
  using (developer_id = auth.uid() or public.is_admin());

drop policy if exists conversations_insert on public.conversations;
create policy conversations_insert on public.conversations
  for insert to authenticated
  with check (
    developer_id = auth.uid()
    and status = 'idle'
    and exists (
      select 1 from public.developer_assignments a
       where a.developer_id = auth.uid()
         and a.repository_id = conversations.repository_id
         and a.active
    )
  );

drop policy if exists conversations_update on public.conversations;
create policy conversations_update on public.conversations
  for update to authenticated
  using (developer_id = auth.uid() or public.is_admin())
  with check (developer_id = auth.uid() or public.is_admin());

drop policy if exists conversations_delete on public.conversations;
create policy conversations_delete on public.conversations
  for delete to authenticated
  using (
    (developer_id = auth.uid() or public.is_admin())
    and status not in ('queued', 'preparing', 'running')
  );

-- pull_requests -------------------------------------------------------------
drop policy if exists pull_requests_select on public.pull_requests;
create policy pull_requests_select on public.pull_requests
  for select to authenticated
  using (developer_id = auth.uid() or public.is_admin());

-- agent_events --------------------------------------------------------------
-- Solo lectura desde el navegador: los eventos los escribe la Edge Function
-- con la service role key, que no pasa por RLS.
drop policy if exists agent_events_select on public.agent_events;
create policy agent_events_select on public.agent_events
  for select to authenticated
  using (
    exists (
      select 1 from public.conversations c
       where c.id = agent_events.conversation_id
         and (c.developer_id = auth.uid() or public.is_admin())
    )
  );

-- platform_settings ---------------------------------------------------------
drop policy if exists settings_select on public.platform_settings;
create policy settings_select on public.platform_settings
  for select to authenticated
  using (true);

drop policy if exists settings_admin_write on public.platform_settings;
create policy settings_admin_write on public.platform_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- audit_log -----------------------------------------------------------------
drop policy if exists audit_admin_select on public.audit_log;
create policy audit_admin_select on public.audit_log
  for select to authenticated
  using (public.is_admin());

-- ===========================================================================
-- Permisos para el cliente (RLS sigue filtrando las filas)
-- ===========================================================================
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update on public.platform_settings to authenticated;
grant select on public.repositories to authenticated;
grant select on public.developer_assignments to authenticated;
grant select on public.github_connections to authenticated;
grant select on public.agent_events to authenticated;
grant select on public.pull_requests to authenticated;
grant select, insert on public.audit_log to authenticated;

-- ===========================================================================
-- Realtime: el chat escucha cambios en conversaciones y eventos
-- ===========================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array['conversations', 'agent_events', 'pull_requests'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;

alter table public.conversations replica identity full;
alter table public.agent_events replica identity full;
alter table public.pull_requests replica identity full;

commit;

-- ===========================================================================
-- DESPUÉS DE EJECUTAR:
--   1. Crea el usuario administrador en Authentication → Users → Add user.
--   2. Ejecuta supabase/promote-admin.sql cambiando el email.
-- ===========================================================================
