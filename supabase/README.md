# Supabase en MenutechIA

Esta carpeta contiene todo lo que hay que ejecutar en Supabase para tener login,
roles y 3 cuentas de OpenHands.

## Qué se crea

Solo objetos con prefijo `mt_` y funciones `mt_*`:

- `mt_profiles`: usuario, correo y rol (`superadmin`, `admin`, `dev`).
- `mt_openhands_accounts`: etiqueta, dueño, URL de OpenHands y nombre del secreto
  en Vault. **No guarda la clave.**
- `mt_conversations` y `mt_messages`: espejo limpio que leen los admins.
- `mt_account_key(account_id)`: devuelve la clave solo al dueño o al superadmin.
- `mt_set_secret(nombre, clave)`: guarda/rota una clave en Vault. Solo superadmin.
- Políticas RLS para que cada rol vea únicamente lo que le corresponde.

## 1. Ejecutar la migración

En **SQL Editor**, pega y ejecuta:

```text
supabase/migrations/001_menutech_multiuser.sql
```

Si el proyecto no tiene Vault habilitado, actívalo en
**Database → Extensions → supabase_vault**. La migración intenta habilitarlo.

## 2. Crear usuarios

En **Authentication → Users**, crea:

- tu usuario de superadmin;
- los usuarios de los admins;
- los usuarios de los devs.

Puedes usar correo y contraseña. Si no quieres esperar la confirmación, marca la
opción de auto-confirmar al crear cada usuario. La interfaz no tiene registro
público; desactiva también **Allow new users to sign up** en
**Authentication → Providers → Email**.

## 3. Asignar roles y crear cuentas

Copia `seed.example.sql` a un archivo temporal o pégalo en el SQL Editor después
de cambiar los correos:

```sql
-- Cambia estos correos
update public.mt_profiles set role = 'superadmin' where email = 'TU_CORREO@EJEMPLO.COM';
update public.mt_profiles set role = 'admin'      where email = 'ADMIN@EJEMPLO.COM';
update public.mt_profiles set role = 'dev'        where email in ('DEV1@EJEMPLO.COM', 'DEV2@EJEMPLO.COM');
```

El mismo archivo crea las cuentas:

| Etiqueta | Secreto en Vault |
|---|---|
| Principal | `OH_KEY_OWNER` |
| Dev 1 | `OH_KEY_DEV1` |
| Dev 2 | `OH_KEY_DEV2` |

La consulta final del seed muestra las cuentas y sus dueños para comprobar que
todo quedó bien.

## 4. Guardar las claves

Entra a la aplicación como superadmin, abre **Configuración → Claves de OpenHands**
y pega la clave de cada cuenta. Se guardan cifradas en Vault.

También se pueden crear por SQL:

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
`app.all-hands.dev` → **Settings → Integrations**. La aplicación no guarda tokens
de GitHub: pide a OpenHands la lista de repositorios usando la clave de esa cuenta.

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
- `mt_account_key` comprueba con `mt_can_use_account`: dueño o superadmin.
- Los admins no pueden usar `mt_account_key`; por eso su vista es de solo lectura.
- `base_url` solo acepta `https://app.all-hands.dev` (o con barra final). Si algún
  día usas otro servidor, cambia la restricción `mt_openhands_accounts_base_url_check`.
- La `service_role` no se usa en el frontend.
- No renombres ni borres las tablas `mt_*` con datos en producción sin hacer copia.

## Añadir o quitar cuentas

Para una cuenta nueva:

1. Crea el usuario en Authentication.
2. Ejecuta el seed o inserta su perfil/rol.
3. Inserta una fila en `mt_openhands_accounts` con un `vault_secret_name` nuevo.
4. Guarda la clave desde **Configuración** como superadmin.

Para quitar una cuenta, desactívala con `is_active = false` antes de borrarla.
Así deja de aparecer sin perder el historial del espejo.
