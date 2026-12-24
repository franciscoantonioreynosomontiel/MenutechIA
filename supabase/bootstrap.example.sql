-- Plantilla de alta inicial para el primer superadmin.
-- Cópiala, cambia SUPERADMIN_EMAIL por tu correo y ejecútala después de
-- 001_menutech_multiuser.sql, 002_menutech_account_config.sql y
-- 003_menutech_admin_readonly.sql.
--
-- No guardes correos reales en este archivo. Si quieres una copia local con tu
-- correo, crea supabase/bootstrap.local.sql: está en .gitignore y no se sube.

insert into public.mt_profiles (id, email, display_name, role)
select id, email, 'Frank', 'superadmin'
from auth.users
where lower(email) = lower('SUPERADMIN_EMAIL')
on conflict (id) do update
set email = excluded.email,
    display_name = excluded.display_name,
    role = 'superadmin';

insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select 'Principal', 'principal', p.id, 'OH_KEY_OWNER', 'https://app.all-hands.dev'
from public.mt_profiles p
where lower(p.email) = lower('SUPERADMIN_EMAIL')
on conflict (vault_secret_name) do update
set owner_id = excluded.owner_id,
    label = excluded.label,
    slug = excluded.slug;

insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select 'Dev 1', 'dev1', p.id, 'OH_KEY_DEV1', 'https://app.all-hands.dev'
from public.mt_profiles p
where lower(p.email) = lower('SUPERADMIN_EMAIL')
on conflict (vault_secret_name) do update
set owner_id = excluded.owner_id,
    label = excluded.label,
    slug = excluded.slug;

insert into public.mt_openhands_accounts
  (label, slug, owner_id, vault_secret_name, base_url)
select 'Dev 2', 'dev2', p.id, 'OH_KEY_DEV2', 'https://app.all-hands.dev'
from public.mt_profiles p
where lower(p.email) = lower('SUPERADMIN_EMAIL')
on conflict (vault_secret_name) do update
set owner_id = excluded.owner_id,
    label = excluded.label,
    slug = excluded.slug;

select p.email, p.role, a.label, a.slug, a.vault_secret_name
from public.mt_profiles p
left join public.mt_openhands_accounts a on a.owner_id = p.id
where lower(p.email) = lower('SUPERADMIN_EMAIL');
