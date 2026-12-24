# MenutechIA

Chat propio para usar **OpenHands Cloud** sobre los repositorios de GitHub de cada
persona del equipo. El frontend es HTML, CSS y JavaScript; Supabase aporta login,
roles, aislamiento de datos y almacenamiento cifrado de las claves.

## Páginas

| Página | Para qué sirve |
|---|---|
| `docs/login.html` | Entrar con correo y contraseña. |
| `docs/index.html` | Chat. Superadmin ve las 3 cuentas; admin ve a los devs en solo lectura; dev ve solo la suya. |
| `docs/configuracion.html` | Solo superadmin: crear usuarios, asignar roles, crear cuentas, elegir GitHub/repositorio y guardar claves. |

Las páginas comparten módulos en `docs/assets/js/`. La separación real entre devs
la hace **RLS** en Supabase, no el HTML: aunque alguien abra otra URL, la base de
datos no le devuelve datos ajenos.

## Roles

- **Superadmin**: ve y usa las 3 cuentas de OpenHands. Gestiona usuarios, roles,
  cuentas, repositorios y claves desde **Configuración**.
- **Admin**: ve la actividad de los devs en **solo lectura**. No ve la cuenta del
  superadmin, no tiene claves y no puede entrar en Configuración.
- **Dev**: solo ve su cuenta, su conversación y su chat.

Cada cuenta de OpenHands tiene su propia conexión de GitHub. El repositorio por
defecto se elige en **Configuración**, no en el chat: el dev no ve rutas ni nombres
de repositorio.

## Cómo funciona

```text
Navegador (HTML/CSS/JS)
   │ login Supabase → sesión
   ├─ lee perfiles/cuentas con RLS
   ├─ pide la clave de su cuenta a una función SQL (Vault)
   └─ llama a OpenHands directamente con esa clave
        │
Supabase
   ├─ Auth: usuarios
   ├─ Postgres + RLS: mt_profiles, mt_openhands_accounts, mt_conversations, mt_messages
   ├─ Vault: claves de OpenHands cifradas
   └─ Edge Function opcional: admin-create-user
```

- Las claves **no se guardan en el navegador** ni en una tabla legible por el
  cliente. Viven en **Supabase Vault** y solo se piden en memoria para llamar a
  OpenHands.
- Un dev puede obtener únicamente la clave de su cuenta. Un admin no puede obtener
  ninguna. El superadmin puede obtener las tres.
- Para que un admin vea el trabajo de un dev sin recibir su clave, el navegador
  del dev sincroniza un **espejo** limpio en `mt_conversations` y `mt_messages`.
- Las tablas nuevas usan el prefijo `mt_`. Las migraciones **no modifican ni
  borran** tablas existentes.

## Puesta en marcha

### 1. Crear las tablas y funciones

Abre el **SQL Editor** de tu proyecto Supabase y ejecuta, en este orden:

```text
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
```

La segunda añade el identificador de cuenta (`slug`), el repositorio por defecto,
el modo automático y la función que comprueba si una clave existe en Vault.

### 2. Crear los usuarios

Hay dos caminos:

**A. Desde Configuración (recomendado).** Despliega la Edge Function
`admin-create-user` (ver más abajo). El superadmin crea el usuario con nombre,
correo, contraseña inicial y rol. La función confirma el correo automáticamente.

**B. Desde Supabase.** En **Authentication → Users**, crea las cuentas. Después
ejecuta `supabase/seed.example.sql` (editando los correos) para crear los perfiles
y asignar roles.

La interfaz no tiene registro público. Por seguridad, desactiva **Allow new users
to sign up** en **Authentication → Providers → Email**.

### 3. Primer superadmin y cuentas

El primer superadmin no puede ascender a nadie desde la interfaz: hay que crearlo
en la base de datos. Edita `supabase/seed.example.sql` con tus correos y ejecútalo.

La plantilla visible en GitHub es `supabase/bootstrap.example.sql`: cámbiala y
ejecútala. Si prefieres una copia local con tu correo real, usa
`supabase/bootstrap.local.sql` (está en `.gitignore`, no se sube al repositorio).
Crea tu perfil como `superadmin` y tres cuentas (`Principal`, `Dev 1`, `Dev 2`)
asignadas inicialmente a ti. Después puedes reasignarlas en Configuración.

### 4. Guardar las claves de OpenHands

Entra como **superadmin → Configuración → Cuentas de OpenHands**. Para cada
cuenta:

1. Escribe un nombre visible y un identificador (`dev1`, `dev2`…).
2. Elige el usuario asignado.
3. Pega la API key y guarda. Se cifra en Vault y nunca se vuelve a mostrar.
4. Pulsa **Cargar repositorios** y elige el repositorio por defecto.
5. Decide si esa cuenta publica en `main` o espera a que pidas un Pull Request.

El identificador es lo único que ve el dev; la clave no se muestra ni se envía al
navegador de otro usuario.

También puedes guardar claves por SQL:

```sql
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_OWNER', 'OpenHands principal');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV1', 'OpenHands dev 1');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV2', 'OpenHands dev 2');
```

### 5. Conectar GitHub en cada cuenta de OpenHands

En `app.all-hands.dev`, entra a cada cuenta de OpenHands y conecta su cuenta de
GitHub en **Settings → Integrations**. En Configuración solo guardas qué cuenta de
GitHub corresponde a cada API; la conexión real vive en OpenHands.

### 6. Publicar

GitHub Pages sirve la carpeta `/docs` de la rama `main`. La URL y la anon key de
Supabase están en `docs/assets/js/config.js`.

## Edge Function para crear usuarios

La creación de usuarios desde el navegador necesita la `service_role`, que **nunca**
debe llegar al frontend. Por eso va en una Edge Function que primero comprueba que
quien llama es superadmin.

```bash
supabase functions deploy admin-create-user
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
```

- La función verifica la sesión, lee el rol en `mt_profiles` y solo entonces usa la
  service role para crear el usuario y su perfil.
- Si no despliegas la función, el formulario de Configuración muestra un aviso y
  puedes crear los usuarios en Supabase Authentication.
- Nunca pongas la service role en `docs/` ni en una variable pública.

## Uso

1. Entra en `login.html` con tu correo y contraseña.
2. El chat abre la cuenta que te corresponde. El superadmin puede cambiar entre
   las tres; el admin entre las de los devs; el dev solo tiene la suya.
3. Escribe el problema o la mejora. El agente trabaja en el repositorio
   configurado y responde con un resumen limpio, sin terminal ni rutas.
4. Al terminar, pide **Crear Pull Request** o usa **Publicar en main**.
5. El superadmin cambia el modo automático por cuenta en **Configuración**.

Si el modo automático está activo, la conversación nueva pide a OpenHands hacer
commit y `git push` a `main`/`master` sin Pull Request. Si está apagado, el
asistente deja los cambios y espera la siguiente instrucción.

## Permisos y seguridad

- La seguridad real está en **RLS** y en las funciones `security definer`, no en
  ocultar botones.
- El rol se guarda en `mt_profiles`; no se usa `user_metadata` para autorizar.
- Un dev no puede leer cuentas, conversaciones ni claves de otro dev.
- Un admin solo puede leer cuentas cuyo dueño tenga rol `dev`; nunca la cuenta del
  superadmin.
- Un admin no puede llamar a `mt_account_key` ni usar una cuenta, aunque una cuenta
  quede a su nombre: `mt_can_use_account` exige rol distinto de `admin`. Su vista es
  de solo lectura de verdad.
- El superadmin puede usar las tres cuentas y rotar sus claves.
- `base_url` está restringido a `https://app.all-hands.dev` para que una clave no
  pueda enviarse a otro servidor.
- La `anon key` de Supabase es pública; la `service_role` solo vive en la Edge
  Function.

## Estructura

```text
docs/
  index.html                    chat
  login.html                    acceso
  configuracion.html            superadmin
  assets/styles.css             tema claro con naranja
  assets/js/core.js             Supabase, auth, RLS, Vault, cliente OpenHands, formato
  assets/js/login.js            página de acceso
  assets/js/chat.js             chat por rol y espejo
  assets/js/configuracion.js    usuarios, cuentas, repos, claves y auto
  assets/js/util.js             escapeHtml, el, toast, relativeTime
  assets/js/config.js           URL y anon key de Supabase
  assets/js/vendor/supabase.js
supabase/
  migrations/001_menutech_multiuser.sql
  migrations/002_menutech_account_config.sql
  migrations/003_menutech_admin_readonly.sql
  functions/admin-create-user/index.ts
  bootstrap.example.sql
  seed.example.sql
  README.md
```

## API de OpenHands usada

Cada llamada se hace desde el navegador con la clave de la cuenta seleccionada:

| Uso | Endpoint |
|---|---|
| Validar cuenta | `GET /api/v1/users/me` |
| GitHub de la cuenta | `GET /api/v1/users/git-info` |
| Repositorios (solo Configuración) | `GET /api/v1/git/repositories/search?provider=github&limit=100` |
| Historial | `GET /api/v1/app-conversations/search?limit=20` |
| Crear conversación | `POST /api/v1/app-conversations` |
| Progreso del entorno | `GET /api/v1/app-conversations/start-tasks?ids=…` |
| Estado | `GET /api/v1/app-conversations?ids=…` |
| Eventos | `GET /api/v1/conversation/{id}/events/search?limit=100` |
| Nueva instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

`POST /api/v1/app-conversations` incluye `initial_message`,
`selected_repository` (el de Configuración) y `system_message_suffix`.

## Solución de problemas

- **“Confirma tu correo antes de entrar”**: revisa la bandeja del usuario o
  confírmalo en Authentication → Users.
- **“Cuenta sin clave”**: el superadmin debe guardar la API key en Configuración.
- **“Falta el repositorio”**: el superadmin debe pulsar **Cargar repositorios** y
  elegir uno para esa cuenta.
- **“La función para crear usuarios no está desplegada”**: despliega
  `admin-create-user` o crea el usuario en Authentication.
- **“OpenHands no pudo completar la tarea”**: revisa el crédito de la cuenta y la
  conexión de GitHub.
- **“Sesión caducada”**: vuelve a entrar.

## Límites conocidos

- El navegador de un dev necesita su propia clave en memoria para llamar a
  OpenHands. Un XSS podría robarla; por eso se escapa todo el contenido y se usa
  una librería de Supabase vendorizada. Para aislamiento total haría falta un
  proxy server-side para todas las llamadas.
- El espejo que ve el admin se actualiza cuando el dev usa esta interfaz. Si el
  dev trabaja directamente en `app.all-hands.dev`, esa actividad no aparece.
- No pegues claves ni datos sensibles en el chat: el espejo guarda los mensajes
  para que los admins puedan revisar la actividad.
- Si la rama principal está protegida, GitHub puede rechazar el push. El agente
  lo dirá en el chat.
- Cada cuenta de OpenHands consume sus propios créditos y límites.
