# Supabase en MenutechIA

Esta carpeta contiene lo que hay que ejecutar en Supabase para tener login,
aislamiento por usuario y claves de OpenHands en Vault.

## Qué se crea

Solo objetos con prefijo `mt_` y funciones `mt_*`:

- `mt_profiles`: usuario, correo y perfil de acceso.
- `mt_openhands_accounts`: nombre de la cuenta, dueño, URL de OpenHands, modo
  automático, estado y nombre del secreto en Vault. **No guarda la clave.**
- `mt_conversations` y `mt_messages`: espejo limpio para la vista de solo lectura.
- `mt_objectives`, `mt_objective_assignees`, `mt_objective_events`, `mt_activity`
  y `mt_ideas`: objetivos (con enlace de repositorio opcional), asignaciones por
  dev, bitácora, inicios/cierres de sesión y propuestas del equipo.
- `mt_models`: las tres versiones comprimidas del modelo de bienvenida (alta,
  media y baja) y el póster 2D opcional. Solo una puede estar activa.
- `mt_account_key(account_id)`: devuelve la clave solo a quien puede usar la cuenta.
- `mt_set_secret(nombre, clave)`: guarda o rota una clave en Vault. Solo el
  administrador.
- `mt_account_has_key(account_id)`: dice si una cuenta tiene clave, sin devolverla.
- `mt_create_objective(titulo, devs, idea_id, repository_url)`: solo superadmin;
  crea el objetivo, asigna devs activos, guarda el enlace de repositorio opcional
  y convierte una idea si se indica.
- `mt_activate_model(id)`: solo superadmin; activa un modelo y desactiva el
  anterior. Los perfiles activos y la bienvenida pública solo leen el modelo
  activo.
- Políticas RLS para que cada usuario vea únicamente lo que le corresponde.

## 1. Ejecutar las migraciones

En **SQL Editor**, pega y ejecuta en este orden:

```text
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
supabase/migrations/004_menutech_roles_monitor.sql
supabase/migrations/005_menutech_objectives.sql
supabase/migrations/006_menutech_objective_repo.sql
supabase/migrations/007_menutech_models.sql
supabase/migrations/008_menutech_diagnose.sql
supabase/migrations/009_menutech_public_model.sql
supabase/migrations/010_menutech_poster.sql
supabase/migrations/011_menutech_activity.sql
supabase/migrations/012_menutech_delete_conversations.sql
supabase/migrations/013_menutech_git_provider.sql
supabase/migrations/014_menutech_restaurants.sql
supabase/migrations/015_menutech_cleanup_accounts.sql
```

La segunda añade `slug`, `auto_main` y `mt_account_has_key`. La tercera impide que
un admin o monitor use una cuenta aunque quede a su nombre. La cuarta añade
el rol `monitor` y el estado activo de cada perfil. La quinta añade objetivos,
asignaciones, actividad e ideas; además deja al `monitor` sin acceso a cuentas,
chats ni ideas. La sexta añade el enlace de repositorio por objetivo y permite que
un dev lea el nombre de quien propuso una idea. La séptima añade `mt_models` y
`mt_activate_model` para el modelo 3D de la bienvenida. La octava añade
`mt_diagnose`, que dice si la sesión puede crear tarjetas y guardar claves sin
dejar nada escrito. La novena permite leer el modelo activo sin sesión para la
bienvenida. La décima asegura la columna `poster_url` en instalaciones antiguas.
La undécima guarda los inicios y cierres de sesión del reporte. La duodécima
refuerza que solo el superadmin pueda borrar conversaciones y mensajes del espejo.
La decimotercera fija la conexión de repositorios por cuenta. La decimocuarta
añade el switch `can_restaurants`, la tabla `mt_restaurants` y las funciones
`mt_restaurants_list` y `mt_restaurants_save`; las credenciales del host se
guardan en Vault.

Si el proyecto no tiene Vault habilitado, actívalo en
**Database → Extensions → supabase_vault**. La migración intenta habilitarlo.

## 2. Crear la persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Luego ejecuta
`bootstrap.example.sql` cambiando `ADMIN_EMAIL`. La plantilla solo crea o actualiza
su perfil; no crea usuarios ni cuentas de ejemplo.

Para una copia local con un correo real, usa `bootstrap.local.sql`. Ese archivo
está en `.gitignore` y no se sube al repositorio.

## 3. Crear usuarios

**A. Desde la app.** Despliega las Edge Functions `manage-users` y
`delete-asset`:

```bash
supabase functions deploy manage-users
supabase functions deploy delete-asset
```

`manage-users` crea, edita, elimina y desconecta usuarios. `create-user` se
mantiene como respaldo para proyectos que aún no tengan la función nueva
desplegada; en ese caso el rol se aplica justo después de crear el perfil.

`delete-asset` borra del almacenamiento los archivos de un modelo cuando el
superadmin pulsa **Quitar**. Necesita tres secretos con las credenciales de la
cuenta de archivos:

```bash
supabase secrets set CLOUDINARY_CLOUD_NAME=... CLOUDINARY_API_KEY=... CLOUDINARY_API_SECRET=...
```

Si la función no está desplegada, la app elimina la ficha del modelo y deja los
archivos donde estén, sin mostrar un error.

No crees `SUPABASE_SERVICE_ROLE_KEY` en **Edge Functions → Secrets**: es un nombre
reservado y Supabase lo inyecta solo. Si tu proyecto no lo inyecta, crea
`MENUTECH_SERVICE_ROLE_KEY`; la función lo usa como respaldo.

Después entra en **Configuración → Usuarios** y crea cada usuario con nombre,
correo, contraseña inicial y rol. La función confirma el correo y crea el perfil.

Roles disponibles:

- `dev`: usa el chat con la cuenta que tenga asignada y ve los objetivos que tenga
  asignados. Puede proponer ideas y enviar su trabajo a revisión.
- `monitor`: solo entra al panel de objetivos a página completa. No ve chats,
  cuentas, claves ni ideas.
- `admin`: solo lectura. Ve el espejo de las cuentas de `dev` y los objetivos de
  cada dev en pestañas, pero no puede usar cuentas ni obtener claves.
- `superadmin`: acceso total y único perfil que entra en Configuración. Crea
  objetivos, asigna devs y aprueba o devuelve. No se asigna desde la interfaz.

Cada persona tiene su tarjeta en Configuración. Desde ella el superadmin cambia el
rol, edita nombre, correo o contraseña, desconecta/reconecta y elimina. No se puede
eliminar ni desconectar a sí mismo ni a otra persona con acceso total. Al eliminar
un `dev` se borra también su tarjeta de cuenta con su historial, después de
confirmarlo.

**B. Desde Supabase.** En **Authentication → Users**, crea los usuarios. Después
ejecuta `seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada persona entre
una vez para que se cree su perfil.

La interfaz no tiene registro público; desactiva **Allow new users to sign up** en
**Authentication → Providers → Email**.

## 4. Preparar las cuentas y guardar sus claves

Entra en **Configuración**. La app no crea cuentas nuevas:
muestra las que ya existen en OpenHands.

1. En la tarjeta de cada persona escribe su cuenta de GitHub.
2. Pega la clave de la cuenta en **Clave de la cuenta** y pulsa **Guardar clave**.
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
`app.all-hands.dev` → **Settings → Integrations**. En **Configuración**, en la
tarjeta de cada cuenta,
OpenHands** puedes cargar los repositorios y fijar uno por defecto. En el chat,
cada persona puede cambiarlo entre todos los de su GitHub.

## Objetivos e ideas

- `mt_objectives` guarda el título, el enlace de repositorio opcional y el estado
  global (`pendiente`, `en_revision`, `completado`). El estado se recalcula desde
  las asignaciones.
- `mt_objective_assignees` tiene una fila por dev. El dev solo puede cambiar su
  propia fila entre `pendiente` y `en_revision`; el trigger
  `mt_guard_assignee_changes` rechaza cualquier otro cambio, incluido aprobarse.
- `mt_objective_events` es la bitácora interna de cada cambio.
- `mt_activity` guarda solo `sesion` y `salida`; el reporte la combina con
  `mt_objective_events` para mostrar actividad con fecha y hora.
- `mt_ideas` recibe propuestas de cualquier perfil activo excepto `monitor`. El
  superadmin puede eliminarlas; el autor puede borrar la suya mientras siga nueva.
- `mt_create_objective(titulo, devs, idea_id, repository_url)` valida que quien
  llama sea superadmin, que los devs existan y estén activos, y que la idea siga
  disponible.
- El `monitor` solo puede leer objetivos, asignaciones, perfiles implicados y
  eventos. No tiene políticas para cuentas, conversaciones, mensajes, ideas ni
  claves.

## Comprobar permisos

Con la sesión de un usuario normal, estas consultas deben devolver solo sus filas:

```sql
select * from public.mt_openhands_accounts;
select * from public.mt_conversations;
select * from public.mt_objectives;
```

Con un perfil admin, esto debe fallar:

```sql
select public.mt_account_key('ID_DE_UNA_CUENTA');
```

Con un `monitor`, las cuentas, conversaciones e ideas deben devolver 0 filas, y los
objetivos sí deben verse:

```sql
select count(*) from public.mt_openhands_accounts;
select count(*) from public.mt_conversations;
select count(*) from public.mt_ideas;
select * from public.mt_objectives;
```

Un `dev` no puede aprobarse ni tocar la fila de otra persona. La base debe rechazar
estas sentencias:

```sql
update public.mt_objective_assignees set status = 'completado'
where objective_id = 'ID_DEL_OBJETIVO' and profile_id = auth.uid();

update public.mt_objective_assignees set status = 'completado'
where objective_id = 'ID_DEL_OBJETIVO' and profile_id = 'UUID_DE_OTRO_DEV';
```

### Si Configuración rechaza una acción

Ejecuta el bloque completo en **SQL Editor**, cambiando el correo. Simula la
sesión de esa persona y prueba lo mismo que hace la interfaz; termina con
`rollback`, así que no guarda nada:

```sql
begin;

select set_config(
  'request.jwt.claims',
  json_build_object('sub', p.id, 'role', 'authenticated', 'email', p.email)::text,
  true
)
from public.mt_profiles p
where lower(p.email) = lower('CORREO');

set local role authenticated;

-- 1. Perfil
select public.mt_current_role() as rol,
       public.mt_is_active() as activo,
       public.mt_is_superadmin() as superadmin;

-- 2. Crear una tarjeta
insert into public.mt_openhands_accounts (label, slug, owner_id, vault_secret_name)
select 'Diagnóstico', 'diagnostico', p.id, 'menutech-diagnostico'
from public.mt_profiles p
where lower(p.email) = lower('CORREO')
returning id;

-- 3. Guardar su clave
select public.mt_set_secret('menutech-diagnostico', 'clave-de-prueba');

-- 4. Editar la tarjeta
update public.mt_openhands_accounts
set github_login = 'diagnostico'
where slug = 'diagnostico';

rollback;
```

El primer paso que falle es el que hay que corregir: si se detiene en el 1, el
perfil no es superadmin o está desconectado; si se detiene en el 2, esa sesión no
puede escribir cuentas; si se detiene en el 3, el almacén de claves rechaza la
escritura.

Si el paso 1 sale vacío o el correo no coincide con el de acceso, revisa que
`auth.users` y `mt_profiles` apunten al mismo `id`:

```sql
select u.id, u.email as correo_de_acceso, p.email as correo_del_perfil,
       p.role, p.is_active
from auth.users u
left join public.mt_profiles p on p.id = u.id
order by u.created_at;
```

Para devolver el acceso total a un correo ya existente:

```sql
update public.mt_profiles
set role = 'superadmin', is_active = true
where lower(email) = lower('CORREO');
```

La función `mt_diagnose` hace estas mismas pruebas dentro de la base y es la que
usa Configuración para explicar el motivo cuando una escritura se rechaza.

## Seguridad

- Las claves están en Vault, no en `localStorage`.
- `mt_account_key` comprueba con `mt_can_use_account`: el superadmin o el dueño con
  rol `dev`. Admin y monitor nunca.
- Un admin o monitor no puede usar una cuenta ni obtener su clave, aunque la cuenta
  quede a su nombre.
- `mt_account_has_key` solo devuelve un booleano; nunca la clave.
- El `monitor` no tiene acceso a cuentas, conversaciones, mensajes, claves ni ideas;
  solo al panel de objetivos.
- Los objetivos se protegen con RLS y con triggers, no solo ocultando botones. Un
  dev no puede aprobarse ni cambiar la asignación de otra persona.
- `base_url` solo acepta `https://app.all-hands.dev` (o con barra final). Si algún
  día usas otro servidor, cambia la restricción `mt_openhands_accounts_base_url_check`.
- La `service_role` solo se usa dentro de las Edge Functions `manage-users` y
  `create-user`; nunca en el frontend. La API de la cuenta de archivos solo vive
  en `delete-asset`.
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
