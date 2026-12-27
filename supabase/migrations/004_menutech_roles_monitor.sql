-- MenutechIA: rol monitor y estado de conexión de los usuarios.
--
-- Ejecutar después de 003_menutech_admin_readonly.sql.
-- Solo modifica objetos mt_*; no toca tablas existentes del proyecto.

alter table public.mt_profiles
  add column if not exists is_active boolean not null default true;

alter table public.mt_profiles drop constraint if exists mt_profiles_role_check;
alter table public.mt_profiles
  add constraint mt_profiles_role_check
  check (role in ('superadmin', 'admin', 'dev', 'monitor'));

-- Un perfil desconectado pierde todos los permisos derivados de su rol.
create or replace function public.mt_is_active()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_active from public.mt_profiles p where p.id = auth.uid()),
    false
  )
$$;

create or replace function public.mt_current_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.role
  from public.mt_profiles p
  where p.id = auth.uid() and p.is_active
$$;

-- Monitor se comporta como dev: puede usar la cuenta que tenga asignada y ver
-- su propio espejo. Queda como base para permisos más finos más adelante.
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
        or (a.owner_id = auth.uid() and public.mt_is_active())
        or (public.mt_is_admin() and p.role in ('dev', 'monitor'))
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
      and exists (
        select 1
        from public.mt_openhands_accounts a
        where a.id = p_account_id
          and a.owner_id = auth.uid()
          and public.mt_current_role() <> 'admin'
      )
    )
$$;

-- Solo muestra el estado de la clave a quien puede usar la cuenta.
create or replace function public.mt_account_has_key(p_account_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, vault
as $$
  select exists (
    select 1
    from public.mt_openhands_accounts a
    where a.id = p_account_id
      and public.mt_can_use_account(a.id)
      and exists (
        select 1 from vault.decrypted_secrets d where d.name = a.vault_secret_name
      )
  )
$$;

drop policy if exists mt_profiles_select on public.mt_profiles;
create policy mt_profiles_select on public.mt_profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.mt_is_superadmin()
    or (public.mt_is_admin() and role in ('dev', 'monitor'))
  );

-- Evita quedarse sin ninguna persona con acceso total.
create or replace function public.mt_guard_profile_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.role = 'superadmin' and (new.role <> 'superadmin' or new.is_active = false)
     and not exists (
       select 1 from public.mt_profiles p
       where p.id <> old.id and p.role = 'superadmin' and p.is_active
     ) then
    raise exception 'Debe quedar al menos una persona con acceso total.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists mt_guard_profile_changes on public.mt_profiles;
create trigger mt_guard_profile_changes
  before update on public.mt_profiles
  for each row execute function public.mt_guard_profile_changes();

revoke all on function public.mt_is_active() from public, anon;
revoke all on function public.mt_guard_profile_changes() from public, anon;
grant execute on function public.mt_is_active() to authenticated;
