-- Ejemplo opcional de datos iniciales.
-- Normalmente no necesitas este archivo: crea usuarios desde Configuración y
-- crea las APIs con sus nombres reales.
--
-- Antes debes crear los usuarios en Supabase > Authentication > Users.
-- Cambia ADMIN_EMAIL por el correo de quien administra la cuenta.

insert into public.mt_profiles (id, email, display_name, role)
select
  u.id,
  u.email,
  coalesce(u.raw_user_meta_data ->> 'full_name', u.email),
  'dev'
from auth.users u
on conflict (id) do update set email = excluded.email;

update public.mt_profiles
set role = 'superadmin'
where lower(email) = lower('ADMIN_EMAIL');

select email, display_name
from public.mt_profiles
where lower(email) = lower('ADMIN_EMAIL');
