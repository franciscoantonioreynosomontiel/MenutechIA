-- MenutechIA: panel de restaurantes.
--
-- El superadmin siempre puede usarlo. El resto de perfiles solo cuando su
-- tarjeta tiene activo el switch Restaurantes. Las credenciales del host se
-- guardan en Vault; la tabla solo conserva la referencia del secreto.

alter table public.mt_profiles
  add column if not exists can_restaurants boolean not null default false;

comment on column public.mt_profiles.can_restaurants is
  'Permite ver y editar el panel de restaurantes del chat.';

create or replace function public.mt_can_use_restaurants()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mt_is_active()
    and (
      public.mt_is_superadmin()
      or exists (
        select 1
        from public.mt_profiles p
        where p.id = auth.uid() and p.can_restaurants
      )
    )
$$;

create table if not exists public.mt_restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  host text not null default 'github' check (host in ('github', 'cpanel', 'otro')),
  host_name text,
  link text,
  website text,
  notes text,
  vault_secret_name text not null unique,
  created_by uuid references public.mt_profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mt_restaurants_created_idx
  on public.mt_restaurants (created_at asc);

create or replace function public.mt_restaurant_write_secret(
  p_name text,
  p_user text,
  p_password text
)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_id uuid;
  v_payload text;
begin
  if not public.mt_can_use_restaurants() then
    raise exception 'No autorizado para usar restaurantes.' using errcode = '42501';
  end if;

  v_payload := jsonb_build_object(
    'user', coalesce(p_user, ''),
    'password', coalesce(p_password, '')
  )::text;

  select s.id into v_id from vault.secrets s where s.name = p_name;

  if v_id is null then
    perform vault.create_secret(v_payload, p_name, 'Restaurant host credentials');
  else
    perform vault.update_secret(v_id, v_payload, p_name, 'Restaurant host credentials');
  end if;
end;
$$;

create or replace function public.mt_restaurants_list()
returns table (
  id uuid,
  name text,
  host text,
  host_name text,
  link text,
  website text,
  notes text,
  host_user text,
  host_password text
)
language plpgsql
stable
security definer
set search_path = public, vault
as $$
begin
  if not public.mt_can_use_restaurants() then
    raise exception 'No autorizado para usar restaurantes.' using errcode = '42501';
  end if;

  return query
    select
      r.id,
      r.name,
      r.host,
      r.host_name,
      r.link,
      r.website,
      r.notes,
      coalesce(d.decrypted_secret::jsonb ->> 'user', ''),
      coalesce(d.decrypted_secret::jsonb ->> 'password', '')
    from public.mt_restaurants r
    left join vault.decrypted_secrets d on d.name = r.vault_secret_name
    order by r.created_at asc;
end;
$$;

create or replace function public.mt_restaurants_save(
  p_items jsonb,
  p_deleted uuid[] default '{}'::uuid[]
)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_item jsonb;
  v_id uuid;
  v_secret text;
  v_name text;
  v_host text;
begin
  if not public.mt_can_use_restaurants() then
    raise exception 'No autorizado para usar restaurantes.' using errcode = '42501';
  end if;

  if p_deleted is not null and array_length(p_deleted, 1) > 0 then
    delete from vault.secrets s
      using public.mt_restaurants r
      where r.id = any(p_deleted) and s.name = r.vault_secret_name;
    delete from public.mt_restaurants where id = any(p_deleted);
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_name := btrim(coalesce(v_item ->> 'name', ''));
    continue when v_name = '';

    v_host := lower(coalesce(nullif(v_item ->> 'host', ''), 'github'));
    if v_host not in ('github', 'cpanel', 'otro') then
      v_host := 'otro';
    end if;

    v_id := nullif(v_item ->> 'id', '')::uuid;

    if v_id is null then
      v_id := gen_random_uuid();
      v_secret := 'menutech-rest-' || replace(v_id::text, '-', '');
      insert into public.mt_restaurants (
        id, name, host, host_name, link, website, notes, vault_secret_name, created_by
      ) values (
        v_id,
        left(v_name, 120),
        v_host,
        nullif(btrim(coalesce(v_item ->> 'host_name', '')), ''),
        nullif(btrim(coalesce(v_item ->> 'link', '')), ''),
        nullif(btrim(coalesce(v_item ->> 'website', '')), ''),
        nullif(btrim(coalesce(v_item ->> 'notes', '')), ''),
        v_secret,
        auth.uid()
      );
    else
      v_secret := null;
      update public.mt_restaurants set
        name = left(v_name, 120),
        host = v_host,
        host_name = nullif(btrim(coalesce(v_item ->> 'host_name', '')), ''),
        link = nullif(btrim(coalesce(v_item ->> 'link', '')), ''),
        website = nullif(btrim(coalesce(v_item ->> 'website', '')), ''),
        notes = nullif(btrim(coalesce(v_item ->> 'notes', '')), ''),
        updated_at = now()
      where id = v_id
      returning vault_secret_name into v_secret;

      if v_secret is null then
        raise exception 'El restaurante no existe.' using errcode = 'P0002';
      end if;
    end if;

    perform public.mt_restaurant_write_secret(
      v_secret,
      coalesce(v_item ->> 'host_user', ''),
      coalesce(v_item ->> 'host_password', '')
    );
  end loop;
end;
$$;

alter table public.mt_restaurants enable row level security;

drop policy if exists mt_restaurants_select on public.mt_restaurants;
create policy mt_restaurants_select on public.mt_restaurants
  for select to authenticated
  using (public.mt_can_use_restaurants());

revoke all on table public.mt_restaurants from anon;
grant select on table public.mt_restaurants to authenticated;

revoke all on function public.mt_can_use_restaurants() from public, anon;
revoke all on function public.mt_restaurant_write_secret(text, text, text) from public, anon;
revoke all on function public.mt_restaurants_list() from public, anon;
revoke all on function public.mt_restaurants_save(jsonb, uuid[]) from public, anon;

grant execute on function public.mt_can_use_restaurants() to authenticated;
grant execute on function public.mt_restaurants_list() to authenticated;
grant execute on function public.mt_restaurants_save(jsonb, uuid[]) to authenticated;
