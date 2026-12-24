-- Plantilla de alta inicial para la persona que administra la cuenta.
-- Cópiala, cambia ADMIN_EMAIL por tu correo y ejecútala después de
-- 001_menutech_multiuser.sql, 002_menutech_account_config.sql y
-- 003_menutech_admin_readonly.sql.
--
-- No guardes correos reales en este archivo. Si quieres una copia local con tu
-- correo, crea supabase/bootstrap.local.sql: está en .gitignore y no se sube.
-- Esta plantilla no crea APIs ni usuarios: eso se hace después en Configuración.

insert into public.mt_profiles (id, email, display_name, role)
select
  u.id,
  u.email,
  coalesce(u.raw_user_meta_data ->> 'full_name', u.email),
  'superadmin'
from auth.users u
where lower(u.email) = lower('ADMIN_EMAIL')
on conflict (id) do update
set email = excluded.email,
    display_name = excluded.display_name,
    role = 'superadmin';

select email, display_name
from public.mt_profiles
where lower(email) = lower('ADMIN_EMAIL');
