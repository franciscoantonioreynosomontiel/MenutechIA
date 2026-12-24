# MenutechIA

Chat propio para usar **OpenHands Cloud** sobre los repositorios de GitHub de cada
persona del equipo. El frontend es HTML, CSS y JavaScript; Supabase aporta login,
aislamiento de datos y almacenamiento cifrado de las claves.

## Páginas

| Página | Para qué sirve |
|---|---|
| `docs/login.html` | Entrar con correo y contraseña. |
| `docs/index.html` | Chat. Cada usuario ve su API; quien administra puede cambiar entre todas. |
| `docs/configuracion.html` | Solo para quien administra: crear usuarios, crear APIs y asignarlas. |

Las páginas comparten módulos en `docs/assets/js/`. La separación real la hace
**RLS** en Supabase, no el HTML: aunque alguien abra otra URL, la base de datos no
le devuelve datos ajenos.

## Acceso

- **Quien administra** ve todas las APIs y entra en Configuración.
- **Cada usuario** ve solo su API y su chat.
- No hay registro público. Los usuarios se crean desde Configuración o desde
  Supabase Authentication.
- La interfaz no muestra etiquetas de roles. Los permisos se aplican en la base de
  datos.

Cada API de OpenHands tiene su propia conexión de GitHub. El repositorio se elige
en Configuración; el chat no muestra ni pide repositorios.

## Cómo funciona

```text
Navegador (HTML/CSS/JS)
   │ login Supabase → sesión
   ├─ lee perfiles/APIs con RLS
   ├─ pide la clave de su API a una función SQL (Vault)
   └─ llama a OpenHands directamente con esa clave
        │
Supabase
   ├─ Auth: usuarios
   ├─ Postgres + RLS: mt_profiles, mt_openhands_accounts, mt_conversations, mt_messages
   ├─ Vault: claves de OpenHands cifradas
   └─ Edge Function opcional: create-user
```

- La clave se pega una vez en Configuración. No se guarda en `localStorage`, no se
  vuelve a mostrar y vive cifrada en **Supabase Vault**.
- Cada usuario solo puede pedir la clave de su API. Quien administra puede pedir
  las de todas.
- Para que quien administra vea el trabajo de un usuario sin recibir su clave, el
  navegador del usuario sincroniza un **espejo** limpio en `mt_conversations` y
  `mt_messages`.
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

La migración 002 añade el nombre interno de la API (`slug`), el modo automático y
la función que comprueba si una clave existe en Vault. La 003 impide que un perfil
de solo lectura use una API aunque quede a su nombre.

### 2. Crear la primera persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Después ejecuta
`supabase/bootstrap.example.sql` cambiando `ADMIN_EMAIL` por ese correo. Si tienes
una copia local, usa `supabase/bootstrap.local.sql` (está en `.gitignore`).

La plantilla solo crea o actualiza el perfil de administración. No crea usuarios ni
APIs de ejemplo.

### 3. Crear usuarios

**A. Desde Configuración (recomendado).** Despliega la Edge Function
`create-user` (ver más abajo). El formulario pide nombre, correo y contraseña
inicial. El correo se confirma automáticamente.

**B. Desde Supabase.** En **Authentication → Users**, crea las cuentas. Después
ejecuta `supabase/seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada
persona entre una vez para que se cree su perfil.

La interfaz no tiene registro público. Por seguridad, desactiva **Allow new users
to sign up** en **Authentication → Providers → Email**.

### 4. Crear las APIs y guardar sus claves

Entra como administrador → **Configuración → APIs de OpenHands**:

1. Escribe un nombre para la API y elige el usuario asignado.
2. Guarda. Aparece una tarjeta con el estado **Falta clave**.
3. Pega la API key de OpenHands en **Clave de OpenHands** y pulsa **Guardar clave**.
4. La tarjeta pasa a **Clave guardada**. Desde ahí puedes cambiarla cuando quieras.

No hay que copiar SQL ni entrar al SQL Editor. La clave se envía a una función de
Supabase que solo puede ejecutar quien administra y se guarda cifrada en Vault.

### ¿Por qué Vault y no Edge Function secrets?

Los *secrets* de una Edge Function son variables fijas del despliegue: se cambian
en el panel de Supabase y no desde Configuración. Para tres APIs distintas, rotación
y permisos por usuario, Vault guarda cada clave cifrada y la interfaz solo pide
pegarla. Si se usaran secrets, habría que poner un proxy que reenviara todas las
llamadas a OpenHands y volver a desplegar por cada clave.

Opcional (avanzado): también puedes guardar o rotar claves directamente con SQL:

```sql
select vault.create_secret('API_KEY_DE_OPENHANDS', 'OH_KEY_CUENTA_DE_ANA', 'OpenHands');

select vault.update_secret(
  (select id from vault.secrets where name = 'OH_KEY_CUENTA_DE_ANA'),
  'NUEVA_API_KEY',
  'OH_KEY_CUENTA_DE_ANA',
  'OpenHands'
);
```

### 5. Conectar GitHub y elegir proyecto

En `app.all-hands.dev`, entra a cada cuenta de OpenHands y conecta su cuenta de
GitHub en **Settings → Integrations**.

En **Configuración → APIs de OpenHands**, pulsa **Cargar repositorios** en la API,
elige uno en el desplegable y se guarda. El chat no muestra el repositorio ni sus
rutas; solo usa el que quedó configurado.

### 6. Publicar

GitHub Pages sirve la carpeta `/docs` de la rama `main`. La URL y la anon key de
Supabase están en `docs/assets/js/config.js`.

## Edge Function para crear usuarios

La creación de usuarios desde el navegador necesita la `service_role`, que **nunca**
debe llegar al frontend. Por eso va en una Edge Function que primero comprueba que
quien llama es el administrador.

```bash
supabase functions deploy create-user
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
```

`supabase secrets set ...` es un comando de terminal en la raíz del proyecto, **no**
una línea de `index.ts`. El archivo solo lee el secreto con
`Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')`; la clave nunca se escribe en el código.

También puedes hacerlo sin CLI: **Supabase Dashboard → Edge Functions → Secrets →
Add new secret**, nombre `SUPABASE_SERVICE_ROLE_KEY`, valor de **Project Settings →
API → service_role**. Después vuelve a desplegar la función si el panel lo pide.

- La función verifica la sesión, lee el perfil en `mt_profiles` y solo entonces usa
  la service role para crear el usuario y su perfil.
- Si no despliegas la función, el formulario de Configuración muestra un aviso y
  puedes crear los usuarios en Supabase Authentication.
- Nunca pongas la service role en `docs/` ni en una variable pública.

## Uso

1. Entra en `login.html` con tu correo y contraseña.
2. El chat abre la API que te corresponde. Quien administra puede cambiar entre
   todas; cada usuario solo tiene la suya.
3. Escribe el problema o la mejora. El agente trabaja en el repositorio configurado
   y responde con un resumen limpio, sin terminal ni rutas.
5. Al terminar, pide **Crear Pull Request** o usa **Publicar en main**.
6. El modo automático se cambia por API en **Configuración**.

Si el modo automático está activo, la conversación nueva pide a OpenHands hacer
commit y `git push` a `main`/`master` sin Pull Request. Si está apagado, el
asistente deja los cambios y espera la siguiente instrucción.

## Permisos y seguridad

- La seguridad real está en **RLS** y en las funciones `security definer`, no en
  ocultar botones.
- Cada usuario solo puede leer su perfil, su API, sus conversaciones y su clave.
- Quien administra puede leer y usar todas las APIs.
- Un perfil de solo lectura no puede usar una API ni obtener su clave, aunque la
  API quede a su nombre.
- `base_url` está restringido a `https://app.all-hands.dev` para que una clave no
  pueda enviarse a otro servidor.
- La `anon key` de Supabase es pública; la `service_role` solo vive en la Edge
  Function.

## Estructura

```text
docs/
  index.html                    chat
  login.html                    acceso
  configuracion.html            administración
  assets/styles.css             tema claro con naranja
  assets/js/core.js             Supabase, auth, RLS, Vault, cliente OpenHands, formato
  assets/js/login.js            página de acceso
  assets/js/chat.js             chat limpio y espejo
  assets/js/configuracion.js    usuarios y APIs
  assets/js/util.js             escapeHtml, el, toast, relativeTime
  assets/js/config.js           URL y anon key de Supabase
  assets/js/vendor/supabase.js
supabase/
  migrations/001_menutech_multiuser.sql
  migrations/002_menutech_account_config.sql
  migrations/003_menutech_admin_readonly.sql
  functions/create-user/index.ts
  bootstrap.example.sql
  seed.example.sql
  README.md
```

## API de OpenHands usada

Cada llamada se hace desde el navegador con la clave de la API seleccionada:

| Uso | Endpoint |
|---|---|
| Validar cuenta | `GET /api/v1/users/me` |
| GitHub de la cuenta | `GET /api/v1/users/git-info` |
| Repositorios (Configuración) | `GET /api/v1/git/repositories/search?provider=github&limit=100` |
| Historial | `GET /api/v1/app-conversations/search?limit=20` |
| Crear conversación | `POST /api/v1/app-conversations` |
| Progreso del entorno | `GET /api/v1/app-conversations/start-tasks?ids=…` |
| Estado | `GET /api/v1/app-conversations?ids=…` |
| Eventos | `GET /api/v1/conversation/{id}/events/search?limit=100` |
| Nueva instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

`POST /api/v1/app-conversations` incluye `initial_message`,
`selected_repository` (el repositorio elegido en Configuración) y `system_message_suffix`.

## Solución de problemas

- **“Confirma tu correo antes de entrar”**: revisa la bandeja del usuario o
  confírmalo en Authentication → Users.
- **El enlace de confirmación abre `localhost`**: en Supabase → Authentication →
  URL Configuration, pon la URL de GitHub Pages en **Site URL** y en **Redirect
  URLs** (por ejemplo `https://usuario.github.io/MenutechIA/` y
  `https://usuario.github.io/MenutechIA/login.html`). Vuelve a enviar el correo.
- **“Cuenta sin clave”**: en Configuración, pega la clave en la tarjeta de la API
  y pulsa **Guardar clave**.
- **“Falta el repositorio”**: en Configuración, pulsa **Cargar repositorios** y elige uno.
- **“La función para crear usuarios no está desplegada”**: despliega
  `create-user` o crea el usuario en Authentication.
- **“OpenHands no pudo completar la tarea”**: revisa el crédito de la cuenta y la
  conexión de GitHub.
- **“Sesión caducada”**: vuelve a entrar.

## Límites conocidos

- El navegador de un usuario necesita su propia clave en memoria para llamar a
  OpenHands. Un XSS podría robarla; por eso se escapa todo el contenido y se usa
  una librería de Supabase vendorizada. Para aislamiento total haría falta un
  backend que haga de proxy.
