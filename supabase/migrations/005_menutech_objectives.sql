-- MenutechIA: objetivos, asignaciones, actividad e ideas.
--
-- Ejecutar después de 004_menutech_roles_monitor.sql.
-- Solo crea objetos mt_* y redefine funciones mt_*; no toca tablas existentes.

do $$
begin
  if to_regprocedure('public.mt_is_active()') is null then
    raise exception 'Falta la migración 004_menutech_roles_monitor.sql. Ejecútala antes de la 005.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Monitor deja de usar cuentas y chat: su única vista es el reporte de
-- objetivos. Un dev conserva su cuenta; un admin sigue viendo las cuentas de
-- devs, pero nunca puede usarlas ni obtener su clave.
-- ---------------------------------------------------------------------------
create or replace function public.mt_is_monitor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.mt_current_role() = 'monitor', false)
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
        or (a.owner_id = auth.uid() and public.mt_is_active() and p.role = 'dev')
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
  select public.mt_is_superadmin()
    or (
      public.mt_is_active()
      and public.mt_current_role() = 'dev'
      and exists (
        select 1
        from public.mt_openhands_accounts a
        where a.id = p_account_id and a.owner_id = auth.uid()
      )
    )
$$;

create or replace function public.mt_account_has_key(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, vault
as $$
  select public.mt_can_use_account(p_account_id)
    and exists (
      select 1
      from public.mt_openhands_accounts a
      join vault.decrypted_secrets d on d.name = a.vault_secret_name
      where a.id = p_account_id
    )
$$;

-- ---------------------------------------------------------------------------
-- Objetivos. El estado global se deriva de las asignaciones.
-- ---------------------------------------------------------------------------
create table if not exists public.mt_objectives (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  status text not null default 'pendiente'
    check (status in ('pendiente', 'en_revision', 'completado')),
  created_by uuid references public.mt_profiles (id) on delete set null,
  source_idea_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.mt_objective_assignees (
  objective_id uuid not null references public.mt_objectives (id) on delete cascade,
  profile_id uuid not null references public.mt_profiles (id) on delete cascade,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'en_revision', 'completado')),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.mt_profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (objective_id, profile_id)
);

create table if not exists public.mt_objective_events (
  id uuid primary key default gen_random_uuid(),
  objective_id uuid not null references public.mt_objectives (id) on delete cascade,
  profile_id uuid references public.mt_profiles (id) on delete set null,
  assignee_id uuid references public.mt_profiles (id) on delete set null,
  kind text not null check (kind in ('creado', 'asignado', 'enviado', 'aprobado', 'devuelto')),
  created_at timestamptz not null default now()
);

create table if not exists public.mt_ideas (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.mt_profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  status text not null default 'nueva'
    check (status in ('nueva', 'objetivo', 'descartada')),
  objective_id uuid references public.mt_objectives (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mt_objectives_status_idx
  on public.mt_objectives (status, created_at desc);
create index if not exists mt_assignees_profile_idx
  on public.mt_objective_assignees (profile_id, status);
create index if not exists mt_events_objective_idx
  on public.mt_objective_events (objective_id, created_at desc);
create index if not exists mt_ideas_status_idx
  on public.mt_ideas (status, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers de visibilidad
-- ---------------------------------------------------------------------------
create or replace function public.mt_can_view_objective(p_objective_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.mt_objectives o
    where o.id = p_objective_id
      and (
        public.mt_is_superadmin()
        or public.mt_is_admin()
        or public.mt_is_monitor()
        or (
          public.mt_is_active()
          and exists (
            select 1
            from public.mt_objective_assignees a
            where a.objective_id = o.id and a.profile_id = auth.uid()
          )
        )
      )
  )
$$;

-- Permite que un dev vea el nombre de las personas con las que comparte un
-- objetivo, sin abrir el resto de perfiles.
create or replace function public.mt_shares_objective(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_active()
    and exists (
      select 1
      from public.mt_objective_assignees mine
      join public.mt_objective_assignees other
        on other.objective_id = mine.objective_id
      where mine.profile_id = auth.uid()
        and other.profile_id = p_profile_id
    )
$$;

-- ---------------------------------------------------------------------------
-- Triggers: marcas de tiempo, estado global y bitácora para el reporte.
-- ---------------------------------------------------------------------------
create or replace function public.mt_guard_assignee_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.mt_is_superadmin() then
    return new;
  end if;

  if new.objective_id <> old.objective_id
     or new.profile_id <> old.profile_id
     or new.reviewed_at is distinct from old.reviewed_at
     or new.reviewed_by is distinct from old.reviewed_by then
    raise exception 'No autorizado para cambiar esta asignación.' using errcode = '42501';
  end if;

  if new.status not in ('pendiente', 'en_revision') or old.status = 'completado' then
    raise exception 'No autorizado para cambiar este estado.' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function public.mt_touch_assignee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();

  if new.status = 'en_revision' and old.status is distinct from 'en_revision' then
    new.submitted_at := now();
  elsif new.status = 'pendiente' then
    new.submitted_at := null;
    new.reviewed_at := null;
    new.reviewed_by := null;
  elsif new.status = 'completado' then
    new.reviewed_at := now();
    new.reviewed_by := auth.uid();
  end if;

  return new;
end;
$$;

create or replace function public.mt_sync_objective(p_objective_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select case
    when count(*) = 0 then 'pendiente'
    when bool_and(status = 'completado') then 'completado'
    when bool_or(status in ('en_revision', 'completado')) then 'en_revision'
    else 'pendiente'
  end
  into v_status
  from public.mt_objective_assignees
  where objective_id = p_objective_id;

  update public.mt_objectives
  set status = coalesce(v_status, 'pendiente'),
      completed_at = case when v_status = 'completado' then coalesce(completed_at, now()) else null end,
      updated_at = now()
  where id = p_objective_id;
end;
$$;

create or replace function public.mt_after_assignee_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.mt_sync_objective(new.objective_id);
  return null;
end;
$$;

create or replace function public.mt_log_objective_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
begin
  if tg_table_name = 'mt_objectives' then
    insert into public.mt_objective_events (objective_id, profile_id, kind)
    values (new.id, auth.uid(), 'creado');
    return null;
  end if;

  if tg_op = 'INSERT' then
    insert into public.mt_objective_events (objective_id, profile_id, assignee_id, kind)
    values (new.objective_id, auth.uid(), new.profile_id, 'asignado');
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    v_kind := case new.status
      when 'en_revision' then 'enviado'
      when 'completado' then 'aprobado'
      else 'devuelto'
    end;
    insert into public.mt_objective_events (objective_id, profile_id, assignee_id, kind)
    values (new.objective_id, auth.uid(), new.profile_id, v_kind);
  end if;

  return null;
end;
$$;

drop trigger if exists mt_guard_assignee_changes on public.mt_objective_assignees;
create trigger mt_guard_assignee_changes
  before update on public.mt_objective_assignees
  for each row execute function public.mt_guard_assignee_changes();

drop trigger if exists mt_touch_assignee on public.mt_objective_assignees;
create trigger mt_touch_assignee
  before update on public.mt_objective_assignees
  for each row execute function public.mt_touch_assignee();

drop trigger if exists mt_after_assignee_change on public.mt_objective_assignees;
create trigger mt_after_assignee_change
  after insert or update on public.mt_objective_assignees
  for each row execute function public.mt_after_assignee_change();

drop trigger if exists mt_log_assignee_event on public.mt_objective_assignees;
create trigger mt_log_assignee_event
  after insert or update on public.mt_objective_assignees
  for each row execute function public.mt_log_objective_event();

drop trigger if exists mt_log_objective_event on public.mt_objectives;
create trigger mt_log_objective_event
  after insert on public.mt_objectives
  for each row execute function public.mt_log_objective_event();

-- ---------------------------------------------------------------------------
-- Crear un objetivo con sus personas y, si viene de una idea, enlazarla.
-- Solo el superadmin puede ejecutarlo.
-- ---------------------------------------------------------------------------
create or replace function public.mt_create_objective(
  p_title text,
  p_assignees uuid[],
  p_idea_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
begin
  if not public.mt_is_superadmin() then
    raise exception 'Solo el superadmin puede crear objetivos.' using errcode = '42501';
  end if;

  if v_title = '' or length(v_title) > 200 then
    raise exception 'El objetivo debe tener entre 1 y 200 caracteres.' using errcode = '22001';
  end if;

  if p_assignees is null or cardinality(p_assignees) = 0 then
    raise exception 'Elige al menos una persona.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_assignees) as item(profile_id)
    where not exists (
      select 1
      from public.mt_profiles p
      where p.id = item.profile_id and p.role = 'dev' and p.is_active
    )
  ) then
    raise exception 'Solo puedes asignar a devs activos.' using errcode = '22023';
  end if;

  if p_idea_id is not null and not exists (
    select 1 from public.mt_ideas i where i.id = p_idea_id and i.status = 'nueva'
  ) then
    raise exception 'La idea no existe o ya fue revisada.' using errcode = 'P0002';
  end if;

  insert into public.mt_objectives (title, created_by, source_idea_id)
  values (v_title, auth.uid(), p_idea_id)
  returning id into v_id;

  insert into public.mt_objective_assignees (objective_id, profile_id)
  select v_id, item.profile_id
  from (select distinct unnest(p_assignees) as profile_id) item;

  if p_idea_id is not null then
    update public.mt_ideas
    set status = 'objetivo', objective_id = v_id, updated_at = now()
    where id = p_idea_id;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.mt_objectives enable row level security;
alter table public.mt_objective_assignees enable row level security;
alter table public.mt_objective_events enable row level security;
alter table public.mt_ideas enable row level security;

drop policy if exists mt_objectives_select on public.mt_objectives;
create policy mt_objectives_select on public.mt_objectives
  for select to authenticated
  using (public.mt_can_view_objective(id));

drop policy if exists mt_objectives_insert on public.mt_objectives;
create policy mt_objectives_insert on public.mt_objectives
  for insert to authenticated
  with check (public.mt_is_superadmin());

drop policy if exists mt_objectives_update on public.mt_objectives;
create policy mt_objectives_update on public.mt_objectives
  for update to authenticated
  using (public.mt_is_superadmin())
  with check (public.mt_is_superadmin());

drop policy if exists mt_objectives_delete on public.mt_objectives;
create policy mt_objectives_delete on public.mt_objectives
  for delete to authenticated
  using (public.mt_is_superadmin());

drop policy if exists mt_assignees_select on public.mt_objective_assignees;
create policy mt_assignees_select on public.mt_objective_assignees
  for select to authenticated
  using (public.mt_can_view_objective(objective_id));

drop policy if exists mt_assignees_insert on public.mt_objective_assignees;
create policy mt_assignees_insert on public.mt_objective_assignees
  for insert to authenticated
  with check (public.mt_is_superadmin());

drop policy if exists mt_assignees_update on public.mt_objective_assignees;
create policy mt_assignees_update on public.mt_objective_assignees
  for update to authenticated
  using (
    public.mt_is_superadmin()
    or (
      profile_id = auth.uid()
      and public.mt_is_active()
      and public.mt_current_role() = 'dev'
    )
  )
  with check (
    public.mt_is_superadmin()
    or (
      profile_id = auth.uid()
      and public.mt_is_active()
      and public.mt_current_role() = 'dev'
    )
  );

drop policy if exists mt_assignees_delete on public.mt_objective_assignees;
create policy mt_assignees_delete on public.mt_objective_assignees
  for delete to authenticated
  using (public.mt_is_superadmin());

drop policy if exists mt_objective_events_select on public.mt_objective_events;
create policy mt_objective_events_select on public.mt_objective_events
  for select to authenticated
  using (public.mt_can_view_objective(objective_id));

drop policy if exists mt_ideas_select on public.mt_ideas;
create policy mt_ideas_select on public.mt_ideas
  for select to authenticated
  using (
    public.mt_is_active()
    and public.mt_current_role() in ('superadmin', 'admin', 'dev')
  );

drop policy if exists mt_ideas_insert on public.mt_ideas;
create policy mt_ideas_insert on public.mt_ideas
  for insert to authenticated
  with check (
    author_id = auth.uid()
    and status = 'nueva'
    and objective_id is null
    and public.mt_is_active()
    and public.mt_current_role() in ('superadmin', 'admin', 'dev')
  );

drop policy if exists mt_ideas_update on public.mt_ideas;
create policy mt_ideas_update on public.mt_ideas
  for update to authenticated
  using (public.mt_is_superadmin())
  with check (public.mt_is_superadmin());

drop policy if exists mt_ideas_delete on public.mt_ideas;
create policy mt_ideas_delete on public.mt_ideas
  for delete to authenticated
  using (
    public.mt_is_superadmin()
    or (
      author_id = auth.uid()
      and status = 'nueva'
      and public.mt_is_active()
      and public.mt_current_role() in ('superadmin', 'admin', 'dev')
    )
  );

-- Los monitores necesitan nombres para el reporte; los devs ven a sus
-- compañeros de objetivo.
drop policy if exists mt_profiles_select on public.mt_profiles;
create policy mt_profiles_select on public.mt_profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.mt_is_superadmin()
    or (public.mt_is_admin() and role in ('dev', 'monitor'))
    or (public.mt_is_monitor() and role in ('dev', 'monitor'))
    or public.mt_shares_objective(id)
  );

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
revoke all on table public.mt_objectives from anon;
revoke all on table public.mt_objective_assignees from anon;
revoke all on table public.mt_objective_events from anon;
revoke all on table public.mt_ideas from anon;

grant select, insert, update, delete on table public.mt_objectives to authenticated;
grant select, insert, update, delete on table public.mt_objective_assignees to authenticated;
grant select on table public.mt_objective_events to authenticated;
grant select, insert, update, delete on table public.mt_ideas to authenticated;

revoke all on function public.mt_account_has_key(uuid) from public, anon;
revoke all on function public.mt_is_monitor() from public, anon;
revoke all on function public.mt_can_view_objective(uuid) from public, anon;
revoke all on function public.mt_shares_objective(uuid) from public, anon;
revoke all on function public.mt_create_objective(text, uuid[], uuid) from public, anon;
revoke all on function public.mt_guard_assignee_changes() from public, anon;
revoke all on function public.mt_touch_assignee() from public, anon;
revoke all on function public.mt_sync_objective(uuid) from public, anon;
revoke all on function public.mt_after_assignee_change() from public, anon;
revoke all on function public.mt_log_objective_event() from public, anon;

grant execute on function public.mt_account_has_key(uuid) to authenticated;
grant execute on function public.mt_is_monitor() to authenticated;
grant execute on function public.mt_can_view_objective(uuid) to authenticated;
grant execute on function public.mt_shares_objective(uuid) to authenticated;
grant execute on function public.mt_create_objective(text, uuid[], uuid) to authenticated;
