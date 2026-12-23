-- Ejemplo de datos iniciales para MenutechIA.
--
-- NO lo ejecutes tal cual: cambia los correos por los tuyos.
-- Antes debes crear los usuarios en Supabase > Authentication > Users.
-- Este archivo no toca tablas existentes: solo escribe en mt_*.

-- 1. Crear un perfil para cada usuario de Authentication que aún no lo tenga.
insert into public.mt_profiles (id, email, display_name, role)
select
  u.id,
  u.email,
  coalesce(u.raw_user_meta_data ->> 'full_name', u.email),
  'dev'
from auth.users u
on conflict (id) do update set email = excluded.email;

-- 2. Asignar roles. Cambia estos correos.
update public.mt_profiles set role = 'superadmin' where email = 'TU_CORREO@EJEMPLO.COM';
update public.mt_profiles set role = 'admin'      where email = 'ADMIN@EJEMPLO.COM';
update public.mt_profiles set role = 'dev'        where email in ('DEV1@EJEMPLO.COM', 'DEV2@EJEMPLO.COM');

-- 3. Crear las 3 cuentas de OpenHands.
--    La clave real NO va aquí: se guarda en Vault desde Configuración
--    (superadmin) o con vault.create_secret.
insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select
  'Principal',
  'principal',
  p.id,
  'OH_KEY_OWNER',
  'https://app.all-hands.dev'
from public.mt_profiles p
where p.email = 'TU_CORREO@EJEMPLO.COM'
on conflict (vault_secret_name) do update
  set owner_id = excluded.owner_id,
      label = excluded.label,
      slug = excluded.slug,
      base_url = excluded.base_url;

insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select
  'Dev 1',
  'dev1',
  p.id,
  'OH_KEY_DEV1',
  'https://app.all-hands.dev'
from public.mt_profiles p
where p.email = 'DEV1@EJEMPLO.COM'
on conflict (vault_secret_name) do update
  set owner_id = excluded.owner_id,
      label = excluded.label,
      slug = excluded.slug,
      base_url = excluded.base_url;

insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select
  'Dev 2',
  'dev2',
  p.id,
  'OH_KEY_DEV2',
  'https://app.all-hands.dev'
from public.mt_profiles p
where p.email = 'DEV2@EJEMPLO.COM'
on conflict (vault_secret_name) do update
  set owner_id = excluded.owner_id,
      label = excluded.label,
      slug = excluded.slug,
      base_url = excluded.base_url;

-- 4. Comprobar el resultado.
select a.label, a.slug, a.vault_secret_name, p.email, p.role
from public.mt_openhands_accounts a
join public.mt_profiles p on p.id = a.owner_id
order by a.created_at;

-- 5. Opcional: crear las claves desde SQL en lugar de la interfaz.
-- select vault.create_secret('PEGA_LA_KEY_DE_OPENHANDS', 'OH_KEY_OWNER', 'OpenHands principal');
-- select vault.create_secret('PEGA_LA_KEY_DE_OPENHANDS', 'OH_KEY_DEV1', 'OpenHands dev 1');
-- select vault.create_secret('PEGA_LA_KEY_DE_OPENHANDS', 'OH_KEY_DEV2', 'OpenHands dev 2');
