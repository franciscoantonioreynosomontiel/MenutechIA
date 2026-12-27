# Supabase en MenutechIA

Esta carpeta contiene lo que hay que ejecutar en Supabase para tener login,
aislamiento por usuario y claves de OpenHands en Vault.

## Qué se crea

Solo objetos con prefijo `mt_` y funciones `mt_*`:

- `mt_profiles`: usuario, correo y perfil de acceso.
- `mt_openhands_accounts`: nombre de la cuenta, dueño, URL de OpenHands, modo
  automático, estado y nombre del secreto en Vault. **No guarda la clave.**
- `mt_conversations` y `mt_messages`: espejo limpio para la vista de solo lectura.
- `mt_account_key(account_id)`: devuelve la clave solo a quien puede usar la cuenta.
- `mt_set_secret(nombre, clave)`: guarda o rota una clave en Vault. Solo el
  administrador.
- `mt_account_has_key(account_id)`: dice si una cuenta tiene clave, sin devolverla.
- Políticas RLS para que cada usuario vea únicamente lo que le corresponde.

## 1. Ejecutar las migraciones

En **SQL Editor**, pega y ejecuta en este orden:

```text
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
supabase/migrations/004_menutech_roles_monitor.sql
```

La segunda añade `slug`, `auto_main` y `mt_account_has_key`. La tercera impide que
un perfil de solo lectura use una cuenta aunque quede a su nombre. La cuarta añade
el rol `monitor` (hoy con los mismos permisos que `dev`) y el estado de conexión
de cada perfil.

Si el proyecto no tiene Vault habilitado, actívalo en
**Database → Extensions → supabase_vault**. La migración intenta habilitarlo.

## 2. Crear la persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Luego ejecuta
`bootstrap.example.sql` cambiando `ADMIN_EMAIL`. La plantilla solo crea o actualiza
su perfil; no crea usuarios ni cuentas de ejemplo.

Para una copia local con un correo real, usa `bootstrap.local.sql`. Ese archivo
está en `.gitignore` y no se sube al repositorio.

## 3. Crear usuarios

**A. Desde la app.** Despliega la Edge Function `manage-users`:

```bash
supabase functions deploy manage-users
```

`manage-users` crea, edita, elimina y desconecta usuarios. `create-user` se
mantiene como respaldo para proyectos que aún no tengan la función nueva
desplegada; en ese caso el rol se aplica justo después de crear el perfil.

No crees `SUPABASE_SERVICE_ROLE_KEY` en **Edge Functions → Secrets**: es un nombre
reservado y Supabase lo inyecta solo. Si tu proyecto no lo inyecta, crea
`MENUTECH_SERVICE_ROLE_KEY`; la función lo usa como respaldo.

Después entra en **Configuración → Usuarios** y crea cada usuario con nombre,
correo, contraseña inicial y rol. La función confirma el correo y crea el perfil.

Roles disponibles:

- `dev`: usa el chat con la cuenta que tenga asignada.
- `monitor`: por ahora se comporta igual que `dev`; queda como base para permisos
  de supervisión más finos.
- `admin`: solo lectura. Ve el espejo de las cuentas de `dev` y `monitor`, pero no
  puede usar cuentas ni obtener claves.
- `superadmin`: acceso total y único perfil que entra en Configuración. No se
  asigna desde la interfaz.

En la lista de usuarios, el superadmin puede cambiar el rol, editar nombre, correo
o contraseña, desconectar/reconectar y eliminar. No se puede eliminar ni
desconectar a sí mismo ni a otra persona con acceso total, y un usuario con
cuentas asignadas debe reasignarlas antes de eliminarse.

**B. Desde Supabase.** En **Authentication → Users**, crea los usuarios. Después
ejecuta `seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada persona entre
una vez para que se cree su perfil.

La interfaz no tiene registro público; desactiva **Allow new users to sign up** en
**Authentication → Providers → Email**.

## 4. Preparar las cuentas y guardar sus claves

Entra en **Configuración → Cuentas de OpenHands**. La app no crea cuentas nuevas:
muestra las que ya existen en OpenHands.

1. En cada tarjeta, elige el usuario y escribe su cuenta de GitHub.
2. Pega la API key en **Clave de OpenHands** y pulsa **Guardar clave**.
3. La tarjeta pasa a **Clave guardada**. La clave queda cifrada en Vault.
4. El repositorio por defecto es opcional; el chat puede usar cualquier repositorio
   de esa cuenta de GitHub.

La clave se envía a `mt_set_secret`, que solo puede ejecutar el administrador. No
se guarda en `localStorage` ni se vuelve a mostrar. Opcional (avanzado), puedes
usar SQL directamente:

```sql
select vault.create_secret('API_KEY_DE_OPENHANDS', 'OH_KEY_CUENTA_DE_ANA', 'OpenHands');

select vault.update_secret(
  (select id from vault.secrets where name = 'OH_KEY_CUENTA_DE_ANA'),
  'NUEVA_API_KEY',
  'OH_KEY_CUENTA_DE_ANA',
  'OpenHands'
);
```

## 5. Conectar GitHub

Cada cuenta de OpenHands debe tener su cuenta de GitHub conectada en
`app.all-hands.dev` → **Settings → Integrations**. En **Configuración → Cuentas de
OpenHands** puedes cargar los repositorios y fijar uno por defecto. En el chat,
cada persona puede cambiarlo entre todos los de su GitHub.

## Comprobar permisos

Con la sesión de un usuario normal, estas consultas deben devolver solo sus filas:

```sql
select * from public.mt_openhands_accounts;
select * from public.mt_conversations;
```

Con un perfil de solo lectura, esto debe fallar:

```sql
select public.mt_account_key('ID_DE_UNA_CUENTA');
```

## Seguridad

- Las claves están en Vault, no en `localStorage`.
- `mt_account_key` comprueba con `mt_can_use_account`: el administrador o el dueño
  con perfil distinto de solo lectura.
- Un perfil de solo lectura no puede usar una cuenta ni obtener su clave, aunque la
  cuenta quede a su nombre.
- `mt_account_has_key` solo devuelve un booleano; nunca la clave.
- `base_url` solo acepta `https://app.all-hands.dev` (o con barra final). Si algún
  día usas otro servidor, cambia la restricción `mt_openhands_accounts_base_url_check`.
- La `service_role` solo se usa dentro de las Edge Functions `manage-users` y
  `create-user`; nunca en el frontend.
- No renombres ni borres las tablas `mt_*` con datos en producción sin hacer copia.

## Añadir o quitar cuentas

La interfaz no tiene botón para crear cuentas: se muestran las que ya existen. Si
necesitas una cuarta, créala con SQL usando el perfil de quien administra como
dueño provisional (luego se asigna desde Configuración):

```sql
insert into public.mt_openhands_accounts
  (label, slug, owner_id, github_login, vault_secret_name)
values
  ('Cuenta de Ana', 'cuenta-de-ana', 'UUID_DEL_SUPERADMIN', 'ana-gh', 'OH_KEY_ANA');
```

Después entra en Configuración, asigna el usuario, pega la clave y conecta GitHub.

Para quitar una cuenta, desactívala con `is_active = false` antes de borrarla. Así
deja de aparecer sin perder el historial del espejo.
