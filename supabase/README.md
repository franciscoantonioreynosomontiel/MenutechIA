# Supabase en MenutechIA

Esta carpeta contiene lo que hay que ejecutar en Supabase para tener login,
aislamiento por usuario y claves de OpenHands en Vault.

## Qué se crea

Solo objetos con prefijo `mt_` y funciones `mt_*`:

- `mt_profiles`: usuario, correo y perfil de acceso.
- `mt_openhands_accounts`: nombre de la API, dueño, URL de OpenHands, modo
  automático, estado y nombre del secreto en Vault. **No guarda la clave.**
- `mt_conversations` y `mt_messages`: espejo limpio para la vista de solo lectura.
- `mt_account_key(account_id)`: devuelve la clave solo a quien puede usar la API.
- `mt_set_secret(nombre, clave)`: guarda o rota una clave en Vault. Solo el
  administrador.
- `mt_account_has_key(account_id)`: dice si una API tiene clave, sin devolverla.
- Políticas RLS para que cada usuario vea únicamente lo que le corresponde.

## 1. Ejecutar las migraciones

En **SQL Editor**, pega y ejecuta en este orden:

```text
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
```

La segunda añade `slug`, `auto_main` y `mt_account_has_key`. La tercera impide que
un perfil de solo lectura use una API aunque quede a su nombre.

Si el proyecto no tiene Vault habilitado, actívalo en
**Database → Extensions → supabase_vault**. La migración intenta habilitarlo.

## 2. Crear la persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Luego ejecuta
`bootstrap.example.sql` cambiando `ADMIN_EMAIL`. La plantilla solo crea o actualiza
su perfil; no crea usuarios ni APIs de ejemplo.

Para una copia local con un correo real, usa `bootstrap.local.sql`. Ese archivo
está en `.gitignore` y no se sube al repositorio.

## 3. Crear usuarios

**A. Desde la app.** Despliega la Edge Function `create-user`:

```bash
supabase functions deploy create-user
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
```

`supabase secrets set ...` es un comando de terminal, no una línea de `index.ts`.
El código solo lee `Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')`. También puedes
crear el secreto en **Supabase Dashboard → Edge Functions → Secrets**.

Después entra en **Configuración → Usuarios** y crea cada usuario con nombre,
correo y contraseña inicial. La función confirma el correo y crea el perfil.

**B. Desde Supabase.** En **Authentication → Users**, crea los usuarios. Después
ejecuta `seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada persona entre
una vez para que se cree su perfil.

La interfaz no tiene registro público; desactiva **Allow new users to sign up** en
**Authentication → Providers → Email**.

## 4. Crear APIs y guardar sus claves

Entra en **Configuración → APIs de OpenHands**:

1. Escribe el nombre de la API y elige el usuario.
2. Guarda. Aparece una tarjeta con el estado **Falta clave**.
3. Pega la API key en **Clave de OpenHands** y pulsa **Guardar clave**.
4. La tarjeta pasa a **Clave guardada**. La clave queda cifrada en Vault.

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

Cada API de OpenHands debe tener su cuenta de GitHub conectada en
`app.all-hands.dev` → **Settings → Integrations**. En **Configuración → APIs de
OpenHands**, pulsa **Cargar repositorios** y elige uno. El chat no muestra el
repositorio ni sus rutas.

## Comprobar permisos

Con la sesión de un usuario normal, estas consultas deben devolver solo sus filas:

```sql
select * from public.mt_openhands_accounts;
select * from public.mt_conversations;
```

Con un perfil de solo lectura, esto debe fallar:

```sql
select public.mt_account_key('ID_DE_UNA_API');
```

## Seguridad

- Las claves están en Vault, no en `localStorage`.
- `mt_account_key` comprueba con `mt_can_use_account`: el administrador o el dueño
  con perfil distinto de solo lectura.
- Un perfil de solo lectura no puede usar una API ni obtener su clave, aunque la
  API quede a su nombre.
- `mt_account_has_key` solo devuelve un booleano; nunca la clave.
- `base_url` solo acepta `https://app.all-hands.dev` (o con barra final). Si algún
  día usas otro servidor, cambia la restricción `mt_openhands_accounts_base_url_check`.
- La `service_role` solo se usa dentro de la Edge Function `create-user`;
  nunca en el frontend.
- No renombres ni borres las tablas `mt_*` con datos en producción sin hacer copia.

## Añadir o quitar APIs

Para una API nueva:

1. Crea el usuario en Configuración (o en Authentication).
2. En Configuración, pulsa **Nueva API**, escribe el nombre y elige el usuario.
3. Pega la clave en la tarjeta y pulsa **Guardar clave**.
4. Conecta GitHub en OpenHands.

Para quitar una API, desactívala con `is_active = false` antes de borrarla. Así deja
de aparecer sin perder el historial del espejo.
