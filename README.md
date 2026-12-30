# MenutechIA

Chat propio para usar **OpenHands Cloud** sobre los repositorios de GitHub de cada
persona del equipo, con paneles laterales de objetivos e ideas dentro del chat. El
frontend es HTML, CSS y JavaScript; Supabase aporta login, aislamiento de datos y
almacenamiento cifrado de las claves. Antes del chat, una bienvenida 3D presenta al
asistente y lleva a cada rol a su interfaz.

## Páginas

| Página | Para qué sirve |
|---|---|
| `docs/index.html` | Raíz: bienvenida con modelo 3D, póster 2D opcional, mensajes y botón **Comenzar**. Solo se muestra con sesión; sin sesión redirige al acceso. |
| `docs/login.html` | Entrar con correo y contraseña. Es la primera pantalla cuando no hay sesión. |
| `docs/bienvenida.html` | Redirección a `index.html` para enlaces antiguos. |
| `docs/chat.html` | Chat con los paneles flotantes de **Objetivos** (izquierda) e **Ideas** (derecha). |
| `docs/monitoreo.html` | Reporte para superadmin, admin y monitor. El superadmin aprueba o devuelve objetivos e ideas; admin y monitor solo miran. |
| `docs/configuracion.html` | Solo para el superadmin: usuarios, fichas, claves, objetivos, repositorio por defecto y modelo de bienvenida. |

Las páginas comparten módulos en `docs/assets/js/`. La separación real la hace
**RLS** en Supabase, no el HTML: aunque alguien abra otra URL, la base de datos no
le devuelve datos ajenos.

## Acceso

- **Quien administra (superadmin)** ve todas las cuentas, todos los perfiles, los
  objetivos y entra en Configuración.
- **Un dev** ve solo su cuenta, su chat y sus objetivos en el panel izquierdo. Puede
  marcar su trabajo como enviado a revisión y proponer ideas en el panel derecho.
- **Un admin** ve las cuentas de los devs, su espejo, los objetivos de cada dev y
  las ideas en `monitoreo.html`, sin crear ni aprobar objetivos.
- **Un monitor** entra por el acceso, ve la bienvenida y **Comenzar** lo lleva al
  reporte a página completa. No entra al chat ni ve ideas.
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
   ├─ carga el modelo 3D activo y elige la calidad del equipo
   ├─ muestra el póster 2D elegido, si existe, mientras carga el modelo
   └─ llama a OpenHands directamente con esa clave
        │
Supabase
   ├─ Auth: usuarios
   ├─ Postgres + RLS: mt_profiles, mt_openhands_accounts, mt_conversations, mt_messages
   ├─ Postgres + RLS: mt_objectives, mt_objective_assignees, mt_objective_events, mt_activity, mt_ideas
   ├─ Postgres + RLS: mt_models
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

## Bienvenida 3D

`docs/index.html` muestra un personaje con `model-viewer`, un globo de texto encima
y el botón **Comenzar**. El primer mensaje siempre es
`Bienvenidos al departamento de sistemas de Menutech.`; los siguientes se editan en
`docs/assets/js/config.js` dentro de `welcome.messages`. No se usan emojis.
`docs/login.html` es el acceso y `docs/bienvenida.html` redirige a la raíz.

- Sin sesión, `index.html` redirige al acceso antes de mostrar la bienvenida. Tras
  entrar, el acceso vuelve a `index.html`; la bienvenida aparece entonces y
  **Comenzar** lleva a cada rol a su interfaz.
- Un `dev` o un `admin` pasa al chat. Un superadmin sin cuenta principal pasa a
  Configuración. El `monitor` pasa a `monitoreo.html`.
- El modelo activo se lee de `mt_models` con permiso público.
- El modelo se toma de `welcome.modelHighUrl`/`modelMediumUrl`/`modelLowUrl`, del
  modelo activo en `mt_models` o de `docs/assets/models/asistente.glb`.
- La calidad se ajusta al equipo. En móvil, red lenta, poca memoria o pocos núcleos
  usa la versión baja y baja el `render-scale`; en un equipo amplio, la alta; en el
  resto, la media. También se puede forzar con `?calidad=alta`, `?calidad=media` o
  `?calidad=baja`.
- En equipos muy limitados (poca memoria o dos núcleos) no se carga el 3D solo: se
  muestra el póster si existe y un botón **Ver en 3D** para que la página no se
  bloquee.
- El póster 2D es opcional. Solo se muestra si el superadmin sube una imagen en
  Configuración o si el modelo activo tiene `poster_url`; si no hay póster, no se
  muestra ningún personaje por defecto.
- El modelo solo se gira: el arrastre rota, pero la rueda y el pellizco no
  acercan, y el clic no mueve la cámara.
- `docs/sw.js` guarda en caché el visor, el decodificador, los modelos y el póster
  para que la segunda visita no vuelva a descargarlos. La revalidación es como
  máximo diaria.

### Subir un modelo

En Configuración, sección **Modelo de bienvenida**, el superadmin arrastra, elige
archivos o elige la carpeta completa. Con `.gltf` debe incluir su `.bin` y las
texturas; con `.glb` no hacen falta archivos aparte. El navegador genera tres GLB
autocontenidos:

| Versión | Texturas | Uso |
|---|---|---|
| Alta | 2048 px | Pantallas grandes con recursos suficientes. |
| Media | 768 px | Equipos normales. |
| Baja | 256 px | Móviles y equipos de gama baja. |

La geometría se comprime con meshopt y las texturas se reducen antes de subirlas.
La versión baja usa compresión meshopt alta para que los móviles antiguos no se
queden sin memoria. El archivo original no se guarda en la base. Al terminar, la
versión activa se guarda en `mt_models` y la anterior se desactiva.

Debajo del modelo activo, Configuración tiene **Póster 2D de bienvenida**. El
superadmin puede elegir una imagen PNG, JPG, WebP o SVG y guardarla en
`poster_url`; esa imagen se ve al inicio mientras carga el modelo 3D. **Usar
personaje** vuelve al SVG por defecto.

### Cloudinary

El proyecto no trae credenciales. Para activar la subida, crea una cuenta de
Cloudinary y una **preset de subida sin firma** que permita archivos sin formato y
la carpeta `menutech/modelos`. Después rellena en `docs/assets/js/config.js`:

```js
cloudinary: {
  cloudName: 'tu-nombre-de-cuenta',
  uploadPreset: 'tu-preset-sin-firma',
  folder: 'menutech/modelos',
},
```

No hace falta pegar la API key ni el secreto: nunca deben ir en `docs/`. Si más
adelante se quieren subidas firmadas, se hace con una Edge Function que guarde el
secreto en Supabase. Mientras no haya credenciales, la sección muestra un aviso y
la bienvenida usa el modelo local o el que ya esté activo.

## Puesta en marcha

### 1. Crear las tablas y funciones

Abre el **SQL Editor** de tu proyecto Supabase y ejecuta, en este orden:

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

La migración 002 añade el nombre interno de la cuenta (`slug`), el modo automático y
la función que comprueba si una clave existe en Vault. La 003 impide que un admin o
monitor use una cuenta aunque quede a su nombre. La 004 añade el rol `monitor` y el
estado activo de cada persona. La 005 añade objetivos, asignaciones, actividad
e ideas. La 006 añade el enlace de repositorio opcional por objetivo y deja que los
devs vean el nombre de quien propuso una idea. La 007 añade `mt_models` para las
tres versiones del modelo de bienvenida y la función que activa una sola a la vez.
La 008 añade el diagnóstico de permisos. La 009 permite leer el modelo activo sin
sesión para la bienvenida. La 010 asegura la columna `poster_url` en instalaciones
que ya tenían `mt_models`. La 011 guarda los inicios y cierres de sesión para el
reporte de actividad.

### 2. Crear la primera persona que administra

Crea su usuario en **Authentication → Users** y confirma el correo. Después ejecuta
`supabase/bootstrap.example.sql` cambiando `ADMIN_EMAIL` por ese correo. Si tienes
una copia local, usa `supabase/bootstrap.local.sql` (está en `.gitignore`).

La plantilla solo crea o actualiza el perfil de administración. No crea usuarios ni
cuentas de ejemplo.

### 3. Crear usuarios

**A. Desde Configuración (recomendado).** Despliega la Edge Function
`manage-users` (ver más abajo). El formulario pide nombre, correo, contraseña
inicial y rol. No se envía correo de confirmación: la cuenta queda lista para
entrar con la contraseña que escribas.

Roles disponibles: `dev` (usa el chat con su cuenta y ve sus objetivos), `monitor`
(solo el panel de objetivos), `admin` (solo lectura de cuentas de devs/monitores y
objetivos) y `superadmin` (acceso total, no se asigna desde la interfaz). Al crear
un `dev` aparece su tarjeta (dos por fila) con la cuenta para completar la clave y el
repositorio.
Cada tarjeta reúne los datos de la persona, su cuenta de repositorios, su clave, su
repositorio por defecto y sus acciones: cambiar rol, editar nombre, correo o
contraseña, desconectar/reconectar y eliminar. Al eliminar un `dev` se borran
también su tarjeta de cuenta y su historial.

**B. Desde Supabase.** En **Authentication → Users**, crea las cuentas. Después
ejecuta `supabase/seed.example.sql` cambiando `ADMIN_EMAIL`, o deja que cada
persona entre una vez para que se cree su perfil.

La interfaz no tiene registro público. Por seguridad, desactiva **Allow new users
to sign up** en **Authentication → Providers → Email**.

### 4. Preparar las cuentas y guardar sus claves

Entra como administrador → **Configuración**. Cada persona con rol `dev` tiene su
tarjeta; la app no crea cuentas nuevas en OpenHands, solo su ficha interna.

1. En la tarjeta de cada persona escribe su cuenta de GitHub.
2. Pega la clave de la cuenta en **Clave de la cuenta** y pulsa **Guardar clave**.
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

En **Configuración** puedes pulsar **Cargar repositorios** en la tarjeta de cada
cuenta si quieres fijar uno por defecto. En el chat, cada persona puede cambiarlo por
cualquier otro repositorio de su GitHub.

Si una cuenta tiene **varias conexiones de GitHub**, pulsa **Cargar conexiones** y
elige en **Conexión de repositorios** la que tenga permiso de escritura. El chat
usará esa conexión exacta; si no eliges ninguna, usa la última como respaldo. Esto
evita que la conversación arranque con una conexión de solo lectura.

### 6. Configurar el modelo de bienvenida

En `docs/assets/js/config.js`, rellena `cloudinary.cloudName` y
`cloudinary.uploadPreset` con una preset sin firma. Después entra a Configuración,
sección **Modelo de bienvenida**, arrastra el `.gltf` con su `.bin` y sus texturas
(o un `.glb`) y activa el resultado. También puedes elegir la carpeta completa. No
hace falta subir nada al repositorio.

### 7. Publicar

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

1. Abre menutech.org. Si no tienes sesión, entra con tu correo y contraseña. Verás
   la bienvenida y, al pulsar **Comenzar**, irás a tu interfaz.
2. El chat abre la cuenta que te corresponde. Quien administra puede cambiar entre
   todas; cada usuario solo tiene la suya.
3. Elige el repositorio en la barra lateral. Se cargan todos los de esa cuenta de
   GitHub y el chat recuerda el último que usaste.
4. Escribe el problema o la mejora. El agente trabaja y responde con un resumen
   limpio, sin terminal ni rutas. Si la conversación estaba en pausa, se reanuda
   automáticamente antes de enviar.
5. Al terminar, el asistente pregunta si quieres preparar la propuesta de cambios.
   Quien administra puede activar el modo automático para publicar directo en la
   rama principal; es la única persona que puede hacerlo.
6. El modo automático se cambia por cuenta en **Configuración** y empieza apagado.

Si el modo automático está activo, la conversación nueva pide a OpenHands hacer
commit y `git push` a `main`/`master` sin Pull Request. Si está apagado, el
asistente deja los cambios y espera la siguiente instrucción.

## Objetivos e ideas

Los paneles viven en `chat.html`: una pestaña vertical **Objetivos** a la izquierda
y otra **Ideas** a la derecha. Flotan sobre el chat sin moverlo y solo se abre uno
a la vez. No hay contadores ni resúmenes: solo la lista y su estado.

- El superadmin escribe los objetivos en Configuración, elige uno o varios devs con
  chips de avatar y puede añadir un enlace de repositorio opcional.
- Cada dev ve solo sus objetivos en el panel. Pulsa **Enviar a revisión** cuando
  termina. En `monitoreo.html` el superadmin **Aprueba** o **Devuelve**; al aprobar,
  el título se tacha.
- En el chat, admin y superadmin pueden cambiar de dev con pestañas. Dentro de cada
  dev aparecen sus pendientes, lo enviado a revisión y lo finalizado. El admin solo
  observa.
- Cualquier perfil activo excepto `monitor` escribe ideas en el panel derecho. Cada
  idea muestra su autor y la fecha, y se puede filtrar por autor. En
  `monitoreo.html` el superadmin aprueba una idea (crea el objetivo con repositorio
  y devs) o la descarta. El autor puede borrar la suya mientras siga nueva.
- `monitoreo.html` es la misma página para el superadmin, el admin y el monitor.
  Muestra una línea por actividad: inicio o cierre de sesión y cambios de un
  objetivo, con nombre, acción, fecha y hora. No hay contadores ni tarjetas vacías.
  El filtro **Todos** o un dev solo cambia la actividad visible; si un dev todavía
  no tiene actividad, no aparece ningún cuadro suyo.
- Solo el superadmin aprueba o devuelve objetivos e ideas. El monitor no ve el
  chat, las cuentas, las claves ni las ideas; el admin sí ve las ideas en
  `monitoreo.html`, sin aprobarlas.

## Permisos y seguridad

- La seguridad real está en **RLS** y en las funciones `security definer`, no en
  ocultar botones.
- Cada dev solo puede leer su perfil, su cuenta, sus conversaciones, su clave y los
  objetivos que tenga asignados.
- El superadmin puede leer y usar todas las cuentas.
- Un admin ve las cuentas de los devs y su espejo, pero no puede usar una cuenta ni
  obtener su clave.
- Un monitor no ve cuentas, conversaciones, claves ni ideas; solo el reporte de
  objetivos.
- Un dev solo puede cambiar su propia asignación entre `pendiente` y `en_revision`.
  La base rechaza cualquier intento de aprobarse o de tocar la fila de otra persona.
- Solo el superadmin crea objetivos, los asigna, aprueba, devuelve y borra.
- `base_url` está restringido a `https://app.all-hands.dev` para que una clave no
  pueda enviarse a otro servidor.
- La `anon key` de Supabase es pública; la `service_role` solo vive en las Edge
  Functions.

## Estructura

```text
docs/
  index.html                    bienvenida 3D, póster y botón Comenzar (raíz)
  login.html                    acceso con correo y contraseña
  bienvenida.html               redirección a index.html (enlaces antiguos)
  chat.html                     chat
  monitoreo.html                reporte de actividad y aprobación de objetivos e ideas
  objetivos.html                redirección a monitoreo.html (enlaces antiguos)
  configuracion.html            administración, objetivos y modelo de bienvenida
  sw.js                         caché del visor y los modelos
  assets/styles.css             tema claro con naranja
  assets/personaje.svg          recurso de ejemplo; no se muestra por defecto
  assets/js/core.js             Supabase, auth, RLS, Vault, cliente OpenHands, formato
  assets/js/login.js            página de acceso
  assets/js/bienvenida.js       mensajes, calidad y destino por rol
  assets/js/model-manager.js    compresión, subida y activación de modelos
  assets/js/chat.js             chat limpio y espejo
  assets/js/panels.js           paneles de objetivos e ideas
  assets/js/restaurants.js      panel de restaurantes del chat
  assets/js/monitoreo.js        reporte de actividad (superadmin, admin y monitor)
  assets/js/configuracion.js    usuarios, fichas, cuentas y modelos
  assets/js/util.js             escapeHtml, el, toast, relativeTime, stripEmoji
  assets/js/config.js           Supabase, Cloudinary y modelo de bienvenida
  assets/js/vendor/supabase.js
  assets/js/vendor/model-viewer.min.js
  assets/js/vendor/meshopt_decoder.js
  assets/js/vendor/gltf-optimizer.js
  assets/models/                respaldo local opcional
supabase/
  migrations/001_menutech_multiuser.sql
  migrations/002_menutech_account_config.sql
  migrations/003_menutech_admin_readonly.sql
  migrations/004_menutech_roles_monitor.sql
  migrations/005_menutech_objectives.sql
  migrations/006_menutech_objective_repo.sql
  migrations/007_menutech_models.sql
  migrations/008_menutech_diagnose.sql
  migrations/009_menutech_public_model.sql
  migrations/010_menutech_poster.sql
  migrations/011_menutech_activity.sql
  migrations/012_menutech_delete_conversations.sql
  migrations/013_menutech_git_provider.sql
  migrations/014_menutech_restaurants.sql
  migrations/015_menutech_cleanup_accounts.sql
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
  persona y pulsa **Guardar clave**.
- **“Sin repositorio”**: en el chat, elige un repositorio en la barra lateral. Si
  no aparece ninguno, conecta GitHub en esa cuenta de OpenHands.
- **“La función para crear usuarios no está desplegada”**: despliega
  `manage-users` o crea el usuario en Authentication.
- **“OpenHands no pudo completar la tarea”**: revisa el crédito de la cuenta y la
  conexión de GitHub.
- **“Sesión caducada”**: vuelve a entrar.
- **La bienvenida no muestra el modelo**: revisa que la migración 007 esté aplicada,
  que el modelo esté activo en Configuración y que `docs/assets/models/asistente.glb`
  exista si no hay modelo en la base. Si cambiaste un archivo con el mismo nombre,
  recarga sin caché o sube una versión nueva.
- **La subida del modelo está desactivada**: faltan `cloudinary.cloudName` y
  `cloudinary.uploadPreset` en `docs/assets/js/config.js`, o la migración 007 no está
  aplicada.
- **“No se pudo subir el modelo”**: revisa que la preset sea sin firma, que permita
  archivos sin formato y la carpeta `menutech/modelos`, y que la cuenta tenga cupo.
- **“Faltan archivos del modelo”**: selecciona el `.gltf` junto con su `.bin` y todas
  las texturas que menciona, no solo el archivo principal.

## Límites conocidos

- El navegador de un usuario necesita su propia clave en memoria para llamar a
  OpenHands. Un XSS podría robarla; por eso se escapa todo el contenido y se usa
  una librería de Supabase vendorizada. Para aislamiento total haría falta un
  backend que haga de proxy.
- La preset sin firma de Cloudinary es pública. Cualquiera puede subir archivos con
  ella dentro de sus límites; restringe la preset a la carpeta y a los formatos
  permitidos. Para subidas firmadas haría falta una Edge Function con el secreto.
- La compresión se hace en el navegador. Un modelo de origen muy grande puede
  agotar la memoria del equipo; el límite práctico son unos 140 MB de archivos de
  entrada y 100 MB por versión subida. Para modelos mayores conviene dividirlos o
  comprimirlos antes.
