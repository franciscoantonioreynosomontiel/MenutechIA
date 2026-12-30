-- Modelos 3D de la bienvenida.
--
-- Cada fila apunta a tres versiones ya comprimidas del mismo modelo (alta,
-- media y baja). Solo hay un modelo activo a la vez. El navegador elige la
-- versión según la capacidad del equipo.

create table if not exists public.mt_models (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Modelo',
  gltf_high_url text not null,
  gltf_medium_url text,
  gltf_low_url text,
  poster_url text,
  size_high bigint,
  size_medium bigint,
  size_low bigint,
  is_active boolean not null default false,
  created_by uuid references public.mt_profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists mt_models_single_active
  on public.mt_models ((is_active))
  where is_active;

create index if not exists mt_models_created_idx
  on public.mt_models (created_at desc);

alter table public.mt_models enable row level security;

drop policy if exists mt_models_select on public.mt_models;
create policy mt_models_select on public.mt_models
  for select to authenticated
  using (
    public.mt_is_active()
    and (is_active or public.mt_is_superadmin())
  );

drop policy if exists mt_models_insert on public.mt_models;
create policy mt_models_insert on public.mt_models
  for insert to authenticated
  with check (public.mt_is_superadmin());

drop policy if exists mt_models_update on public.mt_models;
create policy mt_models_update on public.mt_models
  for update to authenticated
  using (public.mt_is_superadmin())
  with check (public.mt_is_superadmin());

drop policy if exists mt_models_delete on public.mt_models;
create policy mt_models_delete on public.mt_models
  for delete to authenticated
  using (public.mt_is_superadmin());

create or replace function public.mt_activate_model(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.mt_is_superadmin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if not exists (select 1 from public.mt_models where id = p_id) then
    raise exception 'El modelo no existe.';
  end if;

  update public.mt_models set is_active = false where is_active;
  update public.mt_models set is_active = true where id = p_id;
end;
$$;

revoke all on table public.mt_models from anon;
grant select, insert, update, delete on table public.mt_models to authenticated;

revoke all on function public.mt_activate_model(uuid) from public, anon;
grant execute on function public.mt_activate_model(uuid) to authenticated;
