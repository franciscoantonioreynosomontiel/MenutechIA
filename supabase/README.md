# Supabase en MenutechIA

Esta carpeta contiene todo lo que hay que ejecutar en Supabase para tener login,
roles y 3 cuentas de OpenHands.

## Qué se crea

Solo objetos con prefijo `mt_` y funciones `mt_*`:

- `mt_profiles`: usuario, correo y rol (`superadmin`, `admin`, `dev`).
- `mt_openhands_accounts`: nombre visible, identificador (`slug`), dueño, URL de
  OpenHands, GitHub, repositorio por defecto, modo automático, estado y nombre del
  secreto en Vault. **No guarda la clave.**
- `mt_conversations` y `mt_messages`: espejo limpio que leen los admins.
- `mt_account_key(account_id)`: devuelve la clave solo al superadmin o al dueño
  con rol distinto de `admin`.
- `mt_set_secret(nombre, clave)`: guarda/rota una clave en Vault. Solo superadmin.
- `mt_account_has_key(account_id)`: dice si una cuenta tiene clave, sin devolverla.
- Políticas RLS para que cada rol vea únicamente lo que le corresponde.

## 1. Ejecutar las migraciones

En **SQL Editor**, pega y ejecuta en este orden:

```text
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
```

La segunda añade `slug`, `default_repository`, `auto_main` y
`mt_account_has_key`.

Si el proyecto no tiene Vault habilitado, actívalo en
**Database → Extensions → supabase_vault**. La migración intenta habilitarlo.

## 2. Crear usuarios

Hay dos caminos.

**A. Desde la app.** Despliega la Edge Function `admin-create-user`:

```bash
supabase functions deploy admin-create-user
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
```

Después entra como superadmin en **Configuración → Usuarios** y crea cada usuario
con nombre, correo, contraseña inicial y rol. La función confirma el correo y crea
el perfil.

**B. Desde Supabase.** En **Authentication → Users**, crea los usuarios. Luego
ejecuta `seed.example.sql` cambiando los correos para crear los perfiles y roles.

La interfaz no tiene registro público; desactiva **Allow new users to sign up** en
**Authentication → Providers → Email**.

## 3. Primer superadmin y cuentas

Copia `seed.example.sql`, cambia los correos y ejecútalo. Crea:

- un perfil para cada usuario;
- el rol `superadmin`, `admin` o `dev`;
- las 3 cuentas con sus identificadores:

| Etiqueta | Identificador | Secreto en Vault |
|---|---|---|
| Principal | `principal` | `OH_KEY_OWNER` |
| Dev 1 | `dev1` | `OH_KEY_DEV1` |
| Dev 2 | `dev2` | `OH_KEY_DEV2` |

La plantilla visible en GitHub es `bootstrap.example.sql`: cámbiala y ejecútala.
Para un arranque local con un correo real, usa `bootstrap.local.sql`. Ese archivo
está en `.gitignore` y no se sube al repositorio. Crea tu perfil como superadmin y
las tres cuentas asignadas inicialmente a ti; luego las reasignas en Configuración.

## 4. Guardar claves y repositorios

Entra como superadmin → **Configuración → Cuentas de OpenHands**. Para cada cuenta:

1. Nombre visible e identificador.
2. Usuario asignado.
3. API key de OpenHands (se guarda en Vault y no se vuelve a mostrar).
4. **Cargar repositorios** y elegir el repositorio por defecto.
5. Activar o desactivar la publicación directa en `main`.

También se pueden crear claves por SQL:

```sql
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_OWNER', 'OpenHands principal');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV1', 'OpenHands dev 1');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV2', 'OpenHands dev 2');
```

Para rotar una clave ya existente, usa la interfaz (recomendado) o:

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'OH_KEY_DEV1'),
  'NUEVA_KEY',
  'OH_KEY_DEV1',
  'OpenHands dev 1'
);
```

## 5. Conectar GitHub

Cada cuenta de OpenHands debe tener su propia cuenta de GitHub conectada en
`app.all-hands.dev` → **Settings → Integrations**. En Configuración guardas qué
cuenta de GitHub corresponde a cada API y eliges su repositorio por defecto. El
chat no muestra ni pide repositorios.

## Comprobar permisos

Con la sesión de un dev, estas consultas deben devolver solo su fila:

```sql
select * from public.mt_openhands_accounts;
select * from public.mt_conversations;
```

Con la sesión de un admin, `mt_openhands_accounts` debe mostrar solo las cuentas
cuyo dueño es `dev`, nunca la del superadmin.

Con la sesión de un admin, esto debe fallar:

```sql
select public.mt_account_key('ID_DE_UNA_CUENTA_DEV');
```

## Seguridad

- Las claves están en Vault, no en `localStorage`.
- `mt_account_key` comprueba con `mt_can_use_account`: superadmin o dueño con rol
  distinto de `admin`.
- Los admins no pueden usar `mt_account_key`; `mt_can_use_account` también les
  niega el uso aunque una cuenta quede a su nombre. Su vista es de solo lectura.
- `mt_account_has_key` solo devuelve un booleano; nunca la clave.
- `base_url` solo acepta `https://app.all-hands.dev` (o con barra final). Si algún
  día usas otro servidor, cambia la restricción `mt_openhands_accounts_base_url_check`.
- La `service_role` solo se usa dentro de la Edge Function `admin-create-user`;
  nunca en el frontend.
- No renombres ni borres las tablas `mt_*` con datos en producción sin hacer copia.

## Añadir o quitar cuentas

Para una cuenta nueva:

1. Crea el usuario en Configuración (o en Authentication).
2. En Configuración, pulsa **Nueva cuenta**, elige nombre, identificador, usuario,
   GitHub y repositorio.
3. Guarda la API key.
4. Asigna la cuenta al dev.

Para quitar una cuenta, desactívala con `is_active = false` antes de borrarla.
Así deja de aparecer sin perder el historial del espejo.
