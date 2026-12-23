-- ===========================================================================
-- MenutechIA · convertir una cuenta en administrador
--
-- 1. Crea el usuario en Supabase → Authentication → Users → Add user
--    (marca "Auto Confirm User").
-- 2. Cambia el correo de abajo y ejecuta este archivo en el SQL Editor.
-- ===========================================================================

update public.profiles
   set role = 'admin',
       active = true,
       display_name = coalesce(nullif(display_name, ''), 'Administrador')
 where lower(email) = lower('admin@tudominio.com');

-- Comprobación: debe devolver una fila con role = admin.
select id, email, display_name, role, active
  from public.profiles
 where lower(email) = lower('admin@tudominio.com');
