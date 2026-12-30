-- MenutechIA: actividad de sesión para el reporte del monitor.
-- Solo guarda inicio y cierre de sesión; los cambios de objetivos ya viven
-- en mt_objective_events.

create table if not exists public.mt_activity (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.mt_profiles (id) on delete cascade,
  kind text not null check (kind in ('sesion', 'salida')),
  detail text,
  created_at timestamptz not null default now()
);

create index if not exists mt_activity_created_idx
  on public.mt_activity (created_at desc);

alter table public.mt_activity enable row level security;

drop policy if exists mt_activity_select on public.mt_activity;
create policy mt_activity_select on public.mt_activity
  for select to authenticated
  using (
    public.mt_is_superadmin()
    or public.mt_is_admin()
    or public.mt_is_monitor()
    or profile_id = auth.uid()
  );

drop policy if exists mt_activity_insert on public.mt_activity;
create policy mt_activity_insert on public.mt_activity
  for insert to authenticated
  with check (profile_id = auth.uid() and public.mt_is_active());

revoke all on table public.mt_activity from anon;
grant select, insert on table public.mt_activity to authenticated;
