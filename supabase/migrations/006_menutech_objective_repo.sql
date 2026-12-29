-- MenutechIA: enlace de repositorio por objetivo.
--
-- Ejecutar después de 005_menutech_objectives.sql.
-- Solo añade una columna mt_* y redefine funciones/políticas mt_*.

alter table public.mt_objectives
  add column if not exists repository_url text;

alter table public.mt_objectives
  drop constraint if exists mt_objectives_repository_url_check;
alter table public.mt_objectives
  add constraint mt_objectives_repository_url_check
  check (repository_url is null or char_length(repository_url) <= 500);

drop function if exists public.mt_create_objective(text, uuid[], uuid);

create or replace function public.mt_create_objective(
  p_title text,
  p_assignees uuid[],
  p_idea_id uuid default null,
  p_repository_url text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_repo text := nullif(btrim(coalesce(p_repository_url, '')), '');
begin
  if not public.mt_is_superadmin() then
    raise exception 'Solo el superadmin puede crear objetivos.' using errcode = '42501';
  end if;

  if v_title = '' or length(v_title) > 200 then
    raise exception 'El objetivo debe tener entre 1 y 200 caracteres.' using errcode = '22001';
  end if;

  if v_repo is not null and length(v_repo) > 500 then
    raise exception 'El enlace del repositorio es demasiado largo.' using errcode = '22001';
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

  insert into public.mt_objectives (title, created_by, source_idea_id, repository_url)
  values (v_title, auth.uid(), p_idea_id, v_repo)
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

-- Un dev puede leer el nombre de quien propuso una idea, aunque no comparta
-- objetivo con esa persona.
drop policy if exists mt_profiles_select on public.mt_profiles;
create policy mt_profiles_select on public.mt_profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.mt_is_superadmin()
    or (public.mt_is_admin() and role in ('dev', 'monitor'))
    or (public.mt_is_monitor() and role in ('dev', 'monitor'))
    or public.mt_shares_objective(id)
    or (
      public.mt_is_active()
      and public.mt_current_role() in ('superadmin', 'admin', 'dev')
      and exists (
        select 1
        from public.mt_ideas i
        where i.author_id = mt_profiles.id
      )
    )
  );

revoke all on function public.mt_create_objective(text, uuid[], uuid, text) from public, anon;
grant execute on function public.mt_create_objective(text, uuid[], uuid, text) to authenticated;
