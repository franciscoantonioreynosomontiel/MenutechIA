# MenutechIA

Chat propio para usar **OpenHands Cloud** sobre los repositorios de GitHub de cada
persona del equipo. El frontend es HTML, CSS y JavaScript; Supabase aporta login,
aislamiento de datos y almacenamiento cifrado de las claves.

## Páginas

| Página | Para qué sirve |
|---|---|
| `docs/login.html` | Entrar con correo y contraseña. |
| `docs/index.html` | Chat. Cada usuario ve su cuenta y elige el repositorio de su GitHub. |
| `docs/configuracion.html` | Solo para quien administra: usuarios, cuentas, claves y repositorio por defecto. |

Las páginas comparten módulos en `docs/assets/js/`. La separación real la hace
**RLS** en Supabase, no el HTML: aunque alguien abra otra URL, la base de datos no
le devuelve datos ajenos.

## Acceso

- **Quien administra** ve todas las cuentas y entra en Configuración.
- **Cada usuario** ve solo su cuenta y su chat.
- No hay registro público. Los usuarios se crean desde Configuración o desde
  Supabase Authentication.
- Los roles solo se muestran en Configuración y solo para quien administra. Los
  permisos se aplican en la base de datos.

Cada cuenta de OpenHands tiene su propia conexión de GitHub. El repositorio por
defecto es opcional: en el chat cada persona puede cambiar entre los repositorios
de su cuenta de GitHub.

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
   └─ Edge Function opcional: manage-users
```

- La clave se pega una vez en Configuración. No se guarda en `localStorage`, no se
  vuelve a mostrar y vive cifrada en **Supabase Vault**.
- Cada usuario solo puede pedir la clave de su cuenta. Quien administra puede pedir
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
supabase/migrations/004_menutech_roles_monitor.sql
```

La migración 002 añade el nombre interno de la cuenta (`slug`), el modo automático y
la función que comprueba si una clave existe en Vault. La 003 impide que un perfil
de solo lectura use una cuenta aunque quede a su nombre. La 004 añade el rol
`monitor` (hoy con los mismos permisos que `dev`) y el estado de conexión de cada
persona.

### 2. Crear la primera persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Después ejecuta
`supabase/bootstrap.example.sql` cambiando `ADMIN_EMAIL` por ese correo. Si tienes
una copia local, usa `supabase/bootstrap.local.sql` (está en `.gitignore`).

La plantilla solo crea o actualiza el perfil de administración. No crea usuarios ni
cuentas de ejemplo.

### 3. Crear usuarios

**A. Desde Configuración (recomendado).** Despliega la Edge Function
`manage-users` (ver más abajo). El formulario pide nombre, correo, contraseña
inicial y rol. El correo se confirma automáticamente.

Roles disponibles: `dev` (usa el chat con su cuenta), `monitor` (hoy igual que
`dev`), `admin` (solo lectura del espejo) y `superadmin` (acceso total, no se
asigna desde la interfaz). En la lista de usuarios, quien administra puede cambiar
el rol, editar nombre, correo o contraseña, desconectar/reconectar y eliminar.

**B. Desde Supabase.** En **Authentication → Users**, crea las cuentas. Después
ejecuta `supabase/seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada
persona entre una vez para que se cree su perfil.

La interfaz no tiene registro público. Por seguridad, desactiva **Allow new users
to sign up** en **Authentication → Providers → Email**.

### 4. Preparar las cuentas y guardar sus claves

Entra como administrador → **Configuración → Cuentas de OpenHands**. La app no
crea cuentas nuevas: muestra las que ya existen en OpenHands.

1. En cada tarjeta, elige el usuario y escribe su cuenta de GitHub.
2. Pega la API key de OpenHands en **Clave de OpenHands** y pulsa **Guardar clave**.
3. La tarjeta pasa a **Clave guardada**. Desde ahí puedes cambiarla cuando quieras.
4. El repositorio por defecto es opcional: si lo dejas vacío, el chat elige entre
   todos los repositorios de esa cuenta de GitHub.

No hay que copiar SQL para guardar la clave. Se envía a una función de Supabase que
solo puede ejecutar quien administra y se guarda cifrada en Vault.

### ¿Por qué Vault y no Edge Function secrets?

Los *secrets* de una Edge Function son variables fijas del despliegue: se cambian
en el panel de Supabase y no desde Configuración. Para tres cuentas distintas, rotación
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

### 5. Conectar GitHub

En `app.all-hands.dev`, entra a cada cuenta de OpenHands y conecta su cuenta de
GitHub en **Settings → Integrations**.

En **Configuración → Cuentas de OpenHands** puedes pulsar **Cargar repositorios**
si quieres fijar uno por defecto. En el chat, cada persona puede cambiarlo por
cualquier otro repositorio de su GitHub.

### 6. Publicar

GitHub Pages sirve la carpeta `/docs` de la rama `main`. La URL y la anon key de
Supabase están en `docs/assets/js/config.js`.

## Edge Function para gestionar usuarios

La creación y edición de usuarios desde el navegador necesita la `service_role`,
que **nunca** debe llegar al frontend. Por eso va en una Edge Function que primero
comprueba que quien llama es el administrador.

```bash
supabase functions deploy manage-users
```

`manage-users` crea, edita, elimina y desconecta usuarios. `create-user` se mantiene
como respaldo: si la función nueva no está desplegada, el frontend crea el usuario
con `create-user` y aplica el rol justo después.

No agregues `SUPABASE_SERVICE_ROLE_KEY` en **Edge Functions → Secrets**: Supabase
lo inyecta automáticamente y el panel rechaza los nombres que empiezan por
`SUPABASE_`. La función lo lee con `Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')`; la
clave nunca se escribe en el código.

Si tu proyecto no lo inyecta, crea el secreto `MENUTECH_SERVICE_ROLE_KEY` con la
service role. La función lo usa como respaldo. En local, ejecuta la función con un
`.env` que tenga `SUPABASE_URL`, `SUPABASE_ANON_KEY` y
`SUPABASE_SERVICE_ROLE_KEY`.

- La función verifica la sesión, lee el perfil en `mt_profiles` y solo entonces usa
  la service role.
- No deja eliminar ni desconectar a la propia persona ni a otro superadmin. Para
  eliminar a alguien con cuentas asignadas, primero hay que reasignarlas.
- Si no despliegas la función, el formulario de Configuración muestra un aviso y
  puedes crear los usuarios en Supabase Authentication.
- Nunca pongas la service role en `docs/` ni en una variable pública.

## Uso

1. Entra en `login.html` con tu correo y contraseña.
2. El chat abre la cuenta que te corresponde. Quien administra puede cambiar entre
   todas; cada usuario solo tiene la suya.
3. Elige el repositorio en la barra lateral. Se cargan todos los de esa cuenta de
   GitHub y el chat recuerda el último que usaste.
4. Escribe el problema o la mejora. El agente trabaja y responde con un resumen
   limpio, sin terminal ni rutas.
5. Al terminar, pide **Crear Pull Request**. Quien administra puede usar
   **Publicar en main**; es la única persona que puede activar el modo automático.
6. El modo automático se cambia por cuenta en **Configuración** y empieza apagado.

Si el modo automático está activo, la conversación nueva pide a OpenHands hacer
commit y `git push` a `main`/`master` sin Pull Request. Si está apagado, el
asistente deja los cambios y espera la siguiente instrucción.

## Permisos y seguridad

- La seguridad real está en **RLS** y en las funciones `security definer`, no en
  ocultar botones.
- Cada usuario solo puede leer su perfil, su cuenta, sus conversaciones y su clave.
- Quien administra puede leer y usar todas las cuentas.
- Un perfil de solo lectura no puede usar una cuenta ni obtener su clave, aunque la
  cuenta quede a su nombre.
- `base_url` está restringido a `https://app.all-hands.dev` para que una clave no
  pueda enviarse a otro servidor.
- La `anon key` de Supabase es pública; la `service_role` solo vive en las Edge
  Functions.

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
  assets/js/configuracion.js    usuarios y cuentas
  assets/js/util.js             escapeHtml, el, toast, relativeTime
  assets/js/config.js           URL y anon key de Supabase
  assets/js/vendor/supabase.js
supabase/
  migrations/001_menutech_multiuser.sql
  migrations/002_menutech_account_config.sql
  migrations/003_menutech_admin_readonly.sql
  migrations/004_menutech_roles_monitor.sql
  functions/create-user/index.ts
  functions/manage-users/index.ts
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
| Repositorios (Configuración y chat) | `GET /api/v1/git/repositories/search?provider=github&limit=100` |
| Historial | `GET /api/v1/app-conversations/search?limit=20` |
| Crear conversación | `POST /api/v1/app-conversations` |
| Progreso del entorno | `GET /api/v1/app-conversations/start-tasks?ids=…` |
| Estado | `GET /api/v1/app-conversations?ids=…` |
| Eventos | `GET /api/v1/conversation/{id}/events/search?limit=100` |
| Nueva instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

`POST /api/v1/app-conversations` incluye `initial_message`,
`selected_repository` (el repositorio elegido en el chat o el de por defecto) y
`system_message_suffix`.

## Solución de problemas

- **“Confirma tu correo antes de entrar”**: revisa la bandeja del usuario o
  confírmalo en Authentication → Users.
- **El enlace de confirmación abre `localhost`**: en Supabase → Authentication →
  URL Configuration, pon la URL de GitHub Pages en **Site URL** y en **Redirect
  URLs** (por ejemplo `https://usuario.github.io/MenutechIA/` y
  `https://usuario.github.io/MenutechIA/login.html`). Vuelve a enviar el correo.
- **“Cuenta sin clave”**: en Configuración, pega la clave en la tarjeta de la
  cuenta y pulsa **Guardar clave**.
- **“Sin repositorio”**: en el chat, elige un repositorio en la barra lateral. Si
  no aparece ninguno, conecta GitHub en esa cuenta de OpenHands.
- **“La función para crear usuarios no está desplegada”**: despliega
  `manage-users` o crea el usuario en Authentication.
- **“OpenHands no pudo completar la tarea”**: revisa el crédito de la cuenta y la
  conexión de GitHub.
- **“Sesión caducada”**: vuelve a entrar.

## Límites conocidos

- El navegador de un usuario necesita su propia clave en memoria para llamar a
  OpenHands. Un XSS podría robarla; por eso se escapa todo el contenido y se usa
  una librería de Supabase vendorizada. Para aislamiento total haría falta un
  backend que haga de proxy.
