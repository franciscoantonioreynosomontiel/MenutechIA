# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Chat estático (`docs/`) sobre **OpenHands Cloud** con paneles laterales de objetivos
e ideas dentro del chat. El frontend es HTML/CSS/JS; Supabase aporta Auth, Postgres con RLS y Vault
para las claves. Se publica con GitHub Pages desde `/docs`.

La raíz `index.html` presenta un modelo 3D con el póster 2D elegido, si existe, mientras carga, mensajes
en un globo y un botón **Comenzar** que lleva a cada rol a su interfaz. El acceso
vive en `login.html`. Los modelos se comprimen en el navegador y se guardan en tres
calidades (alta, media y baja).

Decisión actual: multiusuario con Supabase y páginas separadas. No hay servidor
propio; la única pieza server-side es la Edge Function opcional `manage-users`, que
usa la service role para crear, editar y eliminar usuarios sin exponerla.
`create-user` se conserva como respaldo.

## Permisos

La base conserva perfiles internos para RLS, pero **la interfaz solo muestra el
rol en Configuración y solo para el superadmin**. Reglas visibles:

- El superadmin ve todas las cuentas, todos los perfiles, el espejo y entra en
  Configuración.
- Un `dev` ve solo su cuenta, su chat y sus objetivos en el panel izquierdo; puede
  cambiar de repositorio entre los de su cuenta de repositorios y proponer ideas.
- Un perfil `admin` ve las cuentas de `dev`, su espejo, los objetivos de cada dev
  en pestañas del panel y la página de revisión en modo lectura, incluidas las
  ideas, sin poder usar cuentas, obtener claves ni cambiar estados.
- `monitor` entra por el login, ve la bienvenida y **Comenzar** lo lleva a
  `monitoreo.html`. No ve chats, cuentas, claves ni ideas. En el reporte solo mira,
  no aprueba.
- Todos los perfiles activos excepto `monitor` pueden proponer ideas. Solo el
  superadmin crea objetivos en Configuración y aprueba o devuelve objetivos e
  ideas en `monitoreo.html`.

## Estructura

```text
docs/index.html                 bienvenida 3D, póster y botón Comenzar (raíz)
docs/login.html                 acceso con correo y contraseña
docs/bienvenida.html            redirección a index.html (enlaces antiguos)
docs/chat.html                  chat
docs/monitoreo.html             reporte de actividad y aprobación de objetivos e ideas
docs/objetivos.html             redirección a monitoreo.html (enlaces antiguos)
docs/configuracion.html         administración (solo superadmin)
docs/sw.js                      caché de modelos y visor
docs/assets/styles.css          tema claro con naranjas (#f97316)
docs/assets/personaje.svg       recurso de ejemplo; no se muestra por defecto
docs/assets/js/core.js          Supabase, auth, RLS, Vault, OhClient, formato
docs/assets/js/login.js         lógica del login
docs/assets/js/bienvenida.js    mensajes, calidad del modelo y destino por rol
docs/assets/js/model-manager.js compresión, empaquetado, subida y borrado de modelos
docs/assets/js/gltf-pack.js     empaqueta .gltf + .bin + texturas en un solo .glb
docs/assets/js/chat.js          chat limpio y espejo
docs/assets/js/panels.js        paneles de objetivos e ideas
docs/assets/js/restaurants.js   panel de restaurantes del chat
docs/assets/js/monitoreo.js     página de reporte de actividad (superadmin, admin y monitor)
docs/assets/js/configuracion.js usuarios, fichas, cuentas y modelos
docs/assets/js/util.js          escapeHtml, el, toast, relativeTime, stripEmoji
docs/assets/js/config.js        URL y anon key de Supabase; Cloudinary y modelo
docs/assets/js/vendor/supabase.js
docs/assets/js/vendor/model-viewer.min.js
docs/assets/js/vendor/meshopt_decoder.js
docs/assets/js/vendor/gltf-optimizer.js
docs/assets/js/vendor/draco/   decodificador Draco local del visor
docs/assets/js/vendor/basis/   transcodificador KTX2/Basis local del visor
docs/assets/models/             modelo local opcional (gitignored salvo .gitkeep)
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
supabase/functions/create-user/index.ts
supabase/functions/manage-users/index.ts
supabase/functions/delete-asset/index.ts
supabase/seed.example.sql
supabase/bootstrap.example.sql    plantilla visible (sin correo real)
supabase/bootstrap.local.sql      local, gitignored (correo real)
supabase/README.md
```

No hay `docs/assets/js/app.js`: se dividió en `core.js` + páginas.

## Modelo de datos

- `mt_profiles(id, email, display_name, role, is_active, can_restaurants)`;
  `id` referencia `auth.users`. `role` es interno (`superadmin`, `admin`, `dev`,
  `monitor`). `can_restaurants` habilita el panel de restaurantes del chat.
- `mt_openhands_accounts(id, label, slug, owner_id, base_url, vault_secret_name,
  github_login, default_repository, git_provider_id, auto_main, is_active)`.
  `git_provider_id` fija cuál conexión de repositorios usa la cuenta cuando hay
  varias del mismo tipo.
  `base_url` restringido a `https://app.all-hands.dev`.
- `mt_conversations(id, account_id, oh_conversation_id, title,
  execution_status, selected_repository, ...)`.
- `mt_messages(id, conversation_id, oh_event_id, role, body, ...)`.
- `mt_objectives(id, title, status, created_by, source_idea_id, repository_url,
  created_at, updated_at, completed_at)`; `status` es `pendiente`, `en_revision`
  o `completado` y se deriva de las asignaciones. `repository_url` es opcional.
- `mt_objective_assignees(objective_id, profile_id, status, submitted_at,
  reviewed_at, reviewed_by, updated_at)`; una fila por dev asignado.
- `mt_objective_events(id, objective_id, profile_id, assignee_id, kind,
  created_at)`; bitácora de `creado`, `asignado`, `enviado`, `aprobado` y
  `devuelto`.
- `mt_activity(id, profile_id, kind, detail, created_at)`; `kind` es `sesion` o
  `salida`. Alimenta el reporte con los inicios y cierres de sesión.
- `mt_ideas(id, author_id, body, status, objective_id, created_at, updated_at)`;
  `status` es `nueva`, `objetivo` o `descartada`.
- `mt_restaurants(id, name, host, host_name, link, website, notes,
  vault_secret_name, created_by, created_at, updated_at)`; `host` es `github`,
  `cpanel` u `otro`. El usuario y la contraseña del host viven en Vault y los
  devuelve `mt_restaurants_list` solo a quien tiene acceso.
- `mt_models(id, name, gltf_high_url, gltf_medium_url, gltf_low_url, poster_url,
  size_high, size_medium, size_low, is_active, created_by, created_at)`; guarda
  las tres versiones ya comprimidas. Solo puede haber un `is_active`.
  `poster_url` es la imagen 2D opcional que se muestra mientras carga el 3D; si
  está vacía no se muestra ningún póster ni personaje por defecto.

Funciones clave:

- `mt_current_role()`, `mt_is_superadmin()`, `mt_is_admin()`,
  `mt_is_monitor()`, `mt_is_active()`.
- `mt_can_view_account(account_id)`: superadmin, dueño `dev` activo o admin si el
  dueño es `dev`. Admin y monitor no ven cuentas de monitor.
- `mt_can_use_account(account_id)`: superadmin, o dueño activo con rol `dev`;
  **admin y monitor nunca**.
- `mt_account_has_key(account_id)`: booleano, sin devolver la clave; solo si
  `mt_can_use_account`.
- `mt_can_view_objective(objective_id)`: superadmin, admin, monitor o dev
  asignado.
- `mt_shares_objective(profile_id)`: deja que un dev vea a sus compañeros de
  objetivo sin abrir el resto de perfiles.
- `mt_create_objective(title, assignees, idea_id, repository_url)`: solo
  superadmin; crea el objetivo, asigna devs activos y, si viene de una idea, la
  marca como objetivo.
- `mt_cleanup_my_duplicate_accounts()`: solo superadmin activo; conserva su cuenta
  con clave y conversaciones y elimina las copias sin clave ni historial.
- `mt_activate_model(id)`: solo superadmin; desactiva el anterior y activa el
  indicado. No devuelve las URLs.
- `mt_can_use_restaurants()`: superadmin activo o perfil activo con
  `can_restaurants`. `mt_restaurants_list()` y `mt_restaurants_save(items, ids)`
  leen y guardan el panel completo; las credenciales pasan por Vault.
- `mt_diagnose()`: devuelve `role`, `active`, `email`, `accounts` y `keys` de la
  sesión actual. Prueba crear una tarjeta y guardar una clave en subtransacciones
  que siempre se deshacen; fuera del superadmin devuelve `skip`. Configuración lo
  usa para explicar por qué se rechazó una escritura.
- Triggers: `mt_guard_assignee_changes` impide que un dev cambie la fila de otra
  persona o se apruebe solo; `mt_touch_assignee` guarda fechas;
  `mt_sync_objective` recalcula el estado global; `mt_log_objective_event` escribe
  la bitácora.

## Flujo

1. La entrada a menutech.org pide sesión primero: si no hay sesión, `index.html`
   redirige a `login.html` antes de mostrar la bienvenida. Tras entrar, `login.html`
   vuelve a `index.html`; la bienvenida aparece entonces con el botón **Comenzar**.
   **Comenzar** lleva al `chat.html`; si el superadmin no tiene cuenta principal, a
   Configuración; si el perfil es `monitor`, a `monitoreo.html`. La cabecera de la
   bienvenida muestra **Monitoreo** a superadmin, admin y monitor, y
   **Configuración** solo al superadmin. `bienvenida.html` redirige a la raíz.
2. `chat.html` asegura el perfil y carga solo las cuentas visibles por RLS.
3. Al abrir una cuenta usable, pide la clave a `mt_account_key` con un cargador
   cacheado. El chat abre siempre la cuenta principal del superadmin (etiqueta con
   “principal” o la primera); no consulta el estado de claves de todas las cuentas.
   Antes de crear una conversación comprueba que la clave pertenece al login
   configurado y usa la conexión de repositorios elegida en la tarjeta; si hay
   varias, la última queda como respaldo.
4. El chat carga repositorios e historial en paralelo y muestra un selector de
   repositorio. Configuración solo puede fijar un `default_repository` opcional; el
   usuario puede cambiarlo. La conversación usa el repositorio elegido en
   `selected_repository`.
5. El perfil `admin` no pide clave; lee `mt_conversations`/`mt_messages` como espejo.
6. El navegador del usuario sincroniza un espejo limpio de mensajes para que el
   perfil `admin` vea la actividad sin recibir la clave.
7. Configuración es una sola página con el alta de usuarios arriba (nombre, correo,
   contraseña y rol) y una cuadrícula de tarjetas debajo, dos por fila (360-520 px),
   una por persona. Solo la ve el superadmin. Al crear un `dev` aparece su tarjeta
   con la cuenta; el superadmin completa ahí la cuenta de repositorios, la clave, el
   repositorio por defecto y el modo automático, y desde el pie cambia el rol, edita
   nombre, correo o contraseña, desconecta/reconecta y elimina. La tarjeta principal
   del superadmin se marca con una etiqueta y no se puede desasignar. La clave se
   pega en la tarjeta y se guarda con `mt_set_secret`; no hay SQL visible. Al crear
   la cuenta no se envía correo: la Edge Function la confirma con
   `email_confirm: true`. Eliminar un `dev` borra primero su tarjeta de cuenta (con
   su historial) y luego el usuario, tras confirmarlo.
8. El chat no tiene botones de PR ni de main. El asistente trabaja, resume y
   pregunta en la conversación si se quiere preparar la propuesta de cambios. El
   modo automático añade `system_message_suffix` para push directo a la rama
   principal. El interruptor automático es solo para superadmin y empieza apagado.
   Al crear una conversación se envía el `git_provider` del repositorio elegido
   y, si la cuenta tiene una sola conexión lista, su `git_provider_id`, para que
   use exactamente esa conexión. Si la conexión necesita reconectarse, se avisa
   antes de crear la conversación. El chat sondea cada 1-2 s y
   muestra una traza en vivo con la acción y el razonamiento depurados; no espera
   a que se refresque la página para pintar los mensajes del asistente. Solo el
   superadmin ve el botón **Eliminar** de cada conversación; un dev no puede borrar
   filas del espejo (`012_menutech_delete_conversations.sql`).
9. Si al enviar un mensaje el entorno de la conversación está en pausa, el chat
   llama a `POST /api/v1/sandboxes/{id}/resume`, espera a que vuelva a estar activo
   y reintenta el envío. Si el entorno ya no existe, pide iniciar una conversación
   nueva.
10. `chat.html` monta `panels.js`: pestaña vertical **Objetivos** a la izquierda y
   **Ideas** a la derecha. Los paneles flotan sobre el chat sin moverlo y solo se
   abre uno a la vez. No hay contadores, resúmenes ni párrafos explicativos.
11. El superadmin escribe el objetivo en Configuración, elige devs con chips y
    puede añadir un enlace de repositorio opcional. Cada dev ve solo sus objetivos
    en el panel y pulsa **Enviar a revisión**. En `monitoreo.html` el superadmin
    **Aprueba** o **Devuelve** cada objetivo; al aprobar, el título se tacha.
    Superadmin y admin cambian de dev con pestañas en el panel y en la revisión.
12. Cualquier perfil activo excepto `monitor` escribe ideas en el panel derecho.
    Cada idea muestra autor y fecha; el filtro superior permite ver las de una
    persona. En `monitoreo.html` el superadmin aprueba una idea (crea el objetivo,
    con repositorio y devs) o la descarta. El autor puede borrar la suya mientras
    siga `nueva`.
13. Los paneles refrescan cada 20 s en el chat y cada 10 s en el reporte, y
    también al volver a la pestaña. No repintan si los datos no cambiaron.
    `monitoreo.html` usa el mismo panel en modo reporte: muestra una línea por
    inicio/cierre de sesión y por cambio de objetivo, con nombre, acción, fecha y
    hora. No hay contadores ni tarjetas por dev; si alguien no tiene actividad, no
    aparece su cuadro. El filtro **Todos** o un dev solo filtra la actividad. Admin
    y monitor no ven acciones de aprobación; admin sí ve las ideas.
14. El superadmin activa **Restaurantes** en la tarjeta de cualquier perfil.
    Entonces ese perfil ve una pestaña flotante abajo a la derecha del chat; el
    panel se despliega hacia arriba y solo lo usa quien tiene el switch o el
    superadmin. La tabla se escribe directamente: al llenar la última fila
    aparece otra vacía. **Guardar** envía todas las filas en una sola operación
    y salta mientras haya cambios pendientes. Las credenciales de un host
    `otro` se guardan en Vault.

## Bienvenida y modelo 3D

- `index.html` muestra un `model-viewer` en el centro, un globo de texto
  encima y el botón **Comenzar** debajo. El primer mensaje es siempre
  `Bienvenidos al departamento de sistemas de Menutech.`; los siguientes salen de
  `CONFIG.welcome.messages`. El globo se puede pulsar o activar con Enter/Espacio
  para avanzar. No hay emojis.
- Mientras carga el 3D se ve el póster 2D solo si existe: `poster_url` del modelo
  activo o `CONFIG.welcome.posterUrl`. Si no hay póster, no se muestra ningún
  personaje por defecto. El póster se puede cambiar en Configuración. Si el modelo
  no está disponible, el póster y el botón siguen funcionando. El modelo se busca
  en este orden: direcciones de `CONFIG.welcome`, modelo activo de `mt_models` y
  `assets/models/asistente.glb`.
- En equipos muy limitados (memoria <= 4 GB o <= 2 núcleos) no se carga el 3D
  automáticamente: se muestra el póster y un botón **Ver en 3D**. Así un móvil
  antiguo no se queda sin memoria al entrar.
- La calidad se elige por equipo: baja en móvil, red lenta, poca memoria o pocos
  núcleos; alta solo en pantallas de 1440 px o más con memoria y núcleos
  suficientes; media en el resto. Se puede forzar con `?calidad=alta`,
  `?calidad=media` o `?calidad=baja`. El visor ajusta `render-scale` (1, 0.85 o
  0.65), sombra y exposición según la calidad. También baja a la versión ligera si
  `downlink` es menor de 4 Mbps o el `rtt` supera 300 ms.
- El `model-viewer` ocupa el avatar con `position: absolute; inset: 0`. Sin eso,
  el contenedor con `min-height` deja altura cero y el modelo activo nunca se
  muestra aunque la fila exista.
- El modelo solo se gira: `camera-controls` con `disable-zoom`, `disable-pan` y
  `disable-tap`. La rueda y el pellizco no acercan, el clic no mueve y el arrastre
  sí rota.
- La gestión del modelo vive en Configuración, debajo de las tarjetas de usuarios.
  El superadmin arrastra archivos, elige archivos o suelta una carpeta completa
  (se recorre con `webkitGetAsEntry` y se guarda la ruta relativa de cada archivo).
  Con `.gltf` debe incluir su `.bin`; las texturas que falten no bloquean la
  subida: se avisan y se sustituyen por un PNG blanco. Con `.glb` no hacen falta
  archivos aparte. La lista muestra el tipo de cada archivo, su tamaño y un botón
  para quitarlo antes de subir.
- Si el modelo ya viene comprimido (Draco, KTX2 o meshopt) se sube **tal cual**,
  sin recomprimir: un solo archivo que ocupa las tres versiones. Si supera
  150 MB tampoco se recomprime. Solo los modelos sin compresión se convierten en
  tres GLB autocontenidos con texturas comprimidas y geometría meshopt: alta
  (2048 px), media (768 px) y baja (256 px con meshopt alto). La versión baja queda
  pensada para equipos y móviles de gama baja.
- Debajo del modelo activo, **Póster 2D de bienvenida** permite elegir una imagen
  PNG, JPG, WebP o SVG y guardarla en `poster_url`; **Quitar póster** la elimina y
  deja la bienvenida sin imagen hasta que se elija otra. La imagen se sube al mismo
  almacenamiento.
- Las versiones se suben al almacenamiento de archivos y se guardan en
  `mt_models`. Al activar una, la anterior se desactiva. Solo el superadmin sube,
  activa o quita modelos. **Quitar** borra la ficha y, si la Edge Function
  `delete-asset` está desplegada, también los archivos; si no lo está, la ficha se
  borra igual y los archivos quedan donde estén.
- `sw.js` guarda en caché el visor, el decodificador, los modelos y el póster
  (incluidos los de Cloudinary) para no descargarlos en cada visita. La revalidación es como
  máximo una vez al día, porque las URLs de subida llevan marca de tiempo.
- `docs/assets/models/asistente.glb` es solo un respaldo local opcional. El
  modelo real se sube desde Configuración.
- `docs/assets/js/vendor/gltf-optimizer.js` es un bundle de navegador de glTF
  Transform y meshoptimizer. Si se regenera, debe conservar las exportaciones
  `optimizeGltf` y `optimizeGlb` y usar el decodificador local
  `assets/js/vendor/meshopt_decoder.js`.
- `docs/assets/js/vendor/model-viewer.min.js` está parcheado para cargar Draco y
  KTX2 desde `assets/js/vendor/draco/` y `assets/js/vendor/basis/`, no desde una
  CDN. Al actualizar el visor hay que volver a aplicar ese cambio.

## Endpoints de OpenHands

- `GET /api/v1/users/me`
- `GET /api/v1/users/git-info`
- `GET /api/v1/git/repositories/search?provider=github&limit=100` (chat y Configuración)
- `GET /api/v1/app-conversations/search?limit=20`
- `POST /api/v1/app-conversations` (`initial_message`, `selected_repository`,
  `system_message_suffix`)
- `GET /api/v1/app-conversations/start-tasks?ids=…`
- `GET /api/v1/app-conversations?ids=…`
- `GET /api/v1/conversation/{id}/events/search?limit=100`
- `POST /api/v1/app-conversations/{id}/send-message`

## Reglas

- Los `id` `nav-email` y `user-email` se conservan por compatibilidad con HTML/JS
  antiguos, aunque el texto que muestran sea el nombre del perfil. No renombrarlos
  sin actualizar ambas páginas a la vez.
- Al cambiar CSS o JS, subir el sello `?v=` de los enlaces en los `.html` para que
  GitHub Pages no mezcle archivos nuevos con caché vieja.
- No volver a guardar claves de cuentas en `localStorage` ni mostrarlas después.
  Se pegan en Configuración y se envían a `mt_set_secret` (Vault).
- No mostrar “Vault”, SQL ni nombres internos de secretos en la interfaz. El campo
  se llama **Clave de la cuenta**.
- Los textos fijos de la interfaz no muestran marcas ni nombres de productos: nada
  de OpenHands, GitHub ni Supabase en títulos, etiquetas, ayudas, errores o enlaces.
  Los identificadores internos del código y la base sí pueden conservarlos. Usar
  `cleanBrandText()` para etiquetas, títulos y errores de interfaz. La única
  excepción es el selector de host del panel Restaurantes, que muestra GitHub,
  cPanel y Otro porque son los valores que eligió la persona que administra.
- Los mensajes generados por el asistente sí pueden nombrar servicios concretos
  cuando el cambio lo requiera (por ejemplo, Supabase, Cloudinary o GitHub). El
  único saneado de esos mensajes es cambiar el nombre de la plataforma del
  asistente por “el asistente” con `cleanAssistantText()`.
- El chat no tiene bienvenida, sugerencias, botones rápidos, atajos visibles ni
  avisos de “sin cuenta”, “sin clave”, “sin repositorio” o “abre Configuración”.
  Solo el selector de cuenta/repositorio, el compositor y la pestaña de
  Restaurantes cuando está habilitada. Si falta algo, se
  deshabilita el envío sin mostrar un aviso.
- No mostrar roles, slugs, IDs internos, rutas absolutas ni terminal en la
  interfaz. La única excepción es el selector de rol de Configuración, visible solo
  para el superadmin. La cuenta se muestra por `label`; el nombre del repositorio
  sí aparece en el selector del chat.
- El selector de cuentas del superadmin colapsa las cuentas que muestran el mismo
  nombre visible, para no repetir tarjetas duplicadas.
- El chat muestra todos los repositorios de la cuenta y recuerda el último por
  cuenta. `default_repository` es solo el valor inicial opcional.
- No usar `user_metadata` para autorizar; el rol vive en `mt_profiles`.
- No dar a `admin` ni a `monitor` acceso a `mt_account_key`.
- La raíz de menutech.org exige sesión: sin sesión redirige a `login.html` y no
  muestra la bienvenida. Tras entrar, `login.html` vuelve a la bienvenida y
  **Comenzar** decide el destino: chat para dev/admin, Configuración para un
  superadmin sin cuenta y `monitoreo.html` para monitor. El primer mensaje del globo
  es fijo y siempre va primero; no añadir emojis.
- El póster 2D es opcional y se muestra mientras carga el 3D. No hay personaje por
  defecto: solo aparece la imagen que el superadmin suba en Configuración, guardada
  en `mt_models.poster_url`. En equipos muy limitados no se carga el 3D solo: se
  muestra el póster si existe y **Ver en 3D**.
- El modelo se muestra con `model-viewer` local y el decodificador meshopt local.
  No cargar el visor desde una CDN ni mostrar marcas de almacenamiento en la
  interfaz. El campo de Configuración se llama **Modelo de bienvenida**.
- Solo el superadmin sube, activa o quita modelos. `mt_models` tiene RLS: los
  perfiles activos y el visitante anónimo solo leen el modelo activo; las
  escrituras son del superadmin. La política pública existe para que la
  bienvenida muestre el modelo antes de iniciar sesión.
- Las subidas nunca guardan el archivo original sin tocar: o se empaqueta en un
  GLB autocontenido, o se generan tres GLB comprimidos (alta, media y baja) con
  geometría meshopt y texturas de 2048, 768 y 256 px. La versión baja usa meshopt
  alto. La única excepción son los modelos que ya llegan comprimidos (Draco, KTX2,
  meshopt) o superan 150 MB: se suben tal cual, sin recomprimir, y las tres
  versiones apuntan al mismo archivo.
- Un modelo comprimido nunca debe rechazarse por su compresión. El visor local ya
  decodifica Draco y KTX2, así que el aviso solo informa de que no se recomprime.
- El bloque binario del `.gltf` sí es obligatorio; una textura ausente se sustituye
  por un PNG blanco y se avisa en la interfaz.
- Las credenciales de Cloudinary que se pueden poner en `config.js` son solo el
  nombre de la cuenta y una preset sin firma. La API key y el secreto nunca van en
  `docs/`; si se necesitan subidas firmadas, van en una Edge Function.
- `sw.js` solo cachea el visor, el decodificador, los modelos y el póster. No
  cachear HTML, respuestas de Auth ni datos de objetivos.
- `monitor` no entra al chat ni ve cuentas, claves o ideas. Entra por el login, ve
  la bienvenida y **Comenzar** lo lleva a `monitoreo.html`. Si se abre `chat.html`,
  el chat lo redirige a `monitoreo.html`. La excepción es que el superadmin le
  active **Restaurantes**: entonces el chat lo deja entrar solo para ese panel,
  sin objetivos ni ideas.
- El panel Restaurantes solo lo ven el superadmin y los perfiles activos con
  `can_restaurants`. Admin y monitor no lo ven por su rol; necesitan el switch de
  su tarjeta. La autorización real está en `mt_can_use_restaurants()` y en las
  funciones `mt_restaurants_*`, no en ocultar la pestaña. Las credenciales del
  host no se guardan en la tabla: van a Vault.
- Solo el superadmin crea objetivos en Configuración, los asigna y aprueba o
  devuelve en `monitoreo.html`. Un dev solo puede cambiar el estado de su propia
  asignación entre `pendiente` y `en_revision`; nunca puede aprobarse.
- Admin y monitor ven el reporte de actividad en `monitoreo.html`, pero no
  escriben ni aprueban objetivos. El reporte muestra solo eventos con datos; el
  filtro por dev no crea tarjetas vacías. El admin también ve las ideas.
- Las ideas las puede proponer cualquier perfil activo excepto `monitor`. El
  superadmin puede borrarlas; el autor puede borrar la suya mientras siga `nueva`.
- La interfaz es visual y limpia: paneles flotantes, pestañas de devs, tarjetas,
  avatares, tachado y animaciones. Ni el chat ni el reporte añaden contadores,
  resúmenes ni párrafos explicativos. Las etiquetas cortas (`Pendiente`,
  `En revisión`, `Completado`) sí son válidas.
- Configuración es privada del superadmin. No mostrar su enlace a nadie más. La
  cuadrícula pinta una tarjeta por persona: la del superadmin (cuenta principal) y
  una por `dev` con su cuenta. `admin` y `monitor` tienen tarjeta sin cuenta y un
  aviso corto de que su rol no usa cuenta ni clave. La principal siempre existe.
- Configuración comprueba `mt_is_superadmin()` al abrir. Si el servidor no
  reconoce la sesión con acceso total, muestra un aviso con el correo de la sesión
  y **Volver a entrar** en lugar del error genérico; si la comprobación no está
  disponible, deja pasar la página. Cualquier escritura rechazada por permisos
  repite esa comprobación antes de mostrar el mensaje.
- Al crear una cuenta no se usa `.select()` después de `.insert()`: la política de
  lectura de `mt_openhands_accounts` no ve la fila recién creada y Postgres
  devuelve una violación de seguridad aunque el perfil sea superadmin. El `id` se
  genera en el navegador y la tarjeta se completa en memoria.
- Configuración carga perfiles y cuentas en paralelo y no recarga todo al guardar
  un campo de la tarjeta: actualiza el dato en memoria y repinta. Las tarjetas
  que faltan solo se intentan crear al abrir la página, al pulsar **Actualizar**
  y después de crear un usuario o cambiar su rol.
- Si la tarjeta de cuenta de un `dev` no se pudo crear, la tarjeta del usuario
  muestra el motivo y un botón **Crear tarjeta**; nunca se ocultan los campos en
  silencio. `ensureDevCards` solo lo reintenta al abrir la página, al pulsar
  **Actualizar** y tras crear un usuario o cambiar su rol; `newCard` reintenta una
  vez con sufijo aleatorio si choca un `slug` o un nombre de secreto.
- La seguridad de objetivos e ideas está en RLS y en `mt_guard_assignee_changes`;
  no confiar en ocultar botones en el HTML.
- No tocar tablas existentes del proyecto Supabase. Todo lo nuevo usa `mt_`.
- No cambiar `base_url` a un dominio arbitrario sin actualizar la restricción.
- La service role solo vive en las Edge Functions; nunca en `docs/`.
- No crear usuarios desde el navegador con la anon key: no es posible de forma
  segura. Usa `manage-users` o Authentication. `create-user` queda como respaldo.
- No permitir que el superadmin se elimine, se desconecte o se quite el acceso a sí
  mismo; la migración 004 además impide dejar el sistema sin un superadmin activo.
- Al eliminar un `dev`, la interfaz borra primero sus tarjetas de cuenta (cascade
  de conversaciones) y luego el usuario, después de confirmarlo. La cuenta principal
  del superadmin nunca se borra porque no se puede eliminar a sí mismo.
- Interfaz y textos en español, tema claro con naranja.
- El chat pinta `MessageEvent` de usuario/asistente y una traza breve de
  `ActionEvent` mientras la conversación está en marcha. La traza usa verbos
  cortos, nombres de archivo sin ruta y el razonamiento depurado; nunca muestra
  terminal, comandos, salidas, bloques de código ni rutas absolutas. Al terminar,
  el mensaje final del asistente reemplaza la traza.
- El chat no debe esperar a un refresco para mostrar mensajes o actividad. El
  mensaje del usuario se pinta al instante, antes de que responda la API, y se
  sustituye por el evento real cuando llega.
- Al enviar el primer mensaje de una conversación nueva, el panel izquierdo
  muestra de inmediato una fila activa con el inicio del mensaje como título,
  estado `Ejecutando` y `ahora`, sin botón de eliminar. Cuando llega el `id` real
  se sustituye por la conversación de la API. Si la plataforma devuelve un título
  genérico (`Conversation a4da2`, `New conversation` o vacío), se conserva el
  inicio del mensaje; si devuelve un título con contenido, se usa ese. Mientras hay una ejecución en curso,
  el sondeo consulta conversación y eventos en paralelo cada 700 ms y no se detiene
  por unos segundos sin eventos: el entorno puede tardar en arrancar. Solo termina
  cuando hay respuesta y la conversación dejó de estar en marcha, o tras 10
  minutos. Al abrir una conversación en marcha también se sondea sin refrescar.
- Solo el superadmin puede eliminar conversaciones desde el chat. La interfaz
  borra la conversación de la API con la clave de la cuenta y su espejo con las
  políticas de `mt_conversations` y `mt_messages`; un dev nunca ve esa acción y la
  base se la rechaza aunque intente llamar a la API directamente.
- Cada cuenta usa su propia clave, su propio cliente, su historial y su repositorio.
  Al cambiar de cuenta se cancela el sondeo y cualquier respuesta en vuelo se
  descarta comparando la época y el `id` de la cuenta. El chat nunca reutiliza la
  clave, los eventos, el repositorio ni el historial de otra cuenta, aunque todas
  compartan el mismo dominio.
- Si hay respuesta del asistente, no mostrar `ErrorEvent` transitorios. Si no la
  hay, traducir el error a un consejo accionable sin marcas (saldo, conexión,
  rama, clave).
- El sufijo del sistema debe pedir tono natural: decir qué revisará, comentar en
  mensajes breves qué hace y qué archivos toca mientras trabaja, resumir qué hizo
  y, si el modo automático está apagado, preguntar si se prepara el PR. Puede
  nombrar servicios concretos si el cambio los requiere, pero no debe presentarse
  con el nombre de la plataforma del asistente ni afirmar que existe un PR si no
  pudo subir la rama. Si el repositorio rechaza la escritura, debe intentar un fork
  en la cuenta conectada y abrir la propuesta desde ahí; si tampoco puede, explicar
  qué permiso falta.
- Eventos: ordenar por `timestamp`; deduplicar por `id`.

## Verificación

`node`/`deno` no ejecutan DOM. Se prueba con Chromium + `puppeteer-core` contra un
servidor local que simula Supabase y OpenHands:

- `config.js` se intercepta para apuntar a `http://127.0.0.1:12012`.
- Supabase falso: auth, `mt_profiles`, `mt_openhands_accounts`, espejo, RPC de
  Vault y Edge Function `manage-users` (con respaldo `create-user`).
- OpenHands falso: `users/me`, repositorios, conversaciones, start-tasks, eventos y
  send-message.
- Escenarios: superadmin (tarjeta principal, tarjeta automática al crear dev con
  cuenta de repositorios, clave, switch auto, chat con repositorio, alta con rol,
  cambio de rol, editar, desconectar/reconectar y eliminar), usuario normal (solo
  su cuenta, selector de repositorio, sin Configuración), admin (espejo, sin
  composer), login, móvil.
- Chat: el selector muestra el nombre de la persona (no `dev1`) y solo cuentas de
  perfiles activos; el superadmin ve **Eliminar** en cada conversación y un dev no;
  la traza de actividad y el mensaje final aparecen sin recargar; la eliminación
  llama a la API de la cuenta elegida y borra el espejo. Al enviar a una conversación
  con el entorno en pausa, se reanuda y se reintenta una vez. Al cambiar de cuenta, las
  peticiones usan la clave nueva y una respuesta atrasada de la cuenta anterior no
  pinta nada en la nueva. La conversación nueva incluye el `git_provider_id` de la
  conexión lista de esa cuenta y se detiene con un aviso si necesita reconectarse.
- Paneles: los paneles flotan y no mueven el chat; Configuración crea objetivos
  con chips y enlace de repositorio; dev ve solo sus objetivos y envía a revisión;
  `monitoreo.html` permite al superadmin aprobar objetivos e ideas. El reporte
  muestra solo actividad con datos, sin contadores ni tarjetas vacías; al pulsar
  un dev filtra solo sus eventos y **Todos** vuelve al conjunto. Admin y monitor
  no ven acciones de aprobación; admin sí ve ideas. Monitor no ve chat ni ideas;
  ideas con autor y filtro; móvil sin
  desbordamiento horizontal. Configuración muestra solo la tarjeta principal
  cuando no hay devs y una tarjeta por persona cuando existen, dos por fila de
  465 px; la de `admin`/`monitor` no pinta cuenta. Con la inserción de cuentas
  bloqueada, la tarjeta muestra el motivo y **Crear tarjeta** vuelve a crear la
  cuenta al desbloquearla. El póster 2D se puede subir y guardar en
  `mt_models.poster_url`.
- La base se prueba con PostgreSQL real y stubs de `auth`/`vault`: RLS por rol,
  `mt_create_objective`, `mt_models`/`mt_activate_model`, transiciones de estado,
  eventos y borrado. El script vive en `/tmp/mtpgt` (no se versiona) y debe
  terminar con `ALL TESTS PASSED`.
- Comprobar que el HTML visible no contiene `OpenHands`, `GitHub` ni `Supabase`; que
  no hay sugerencias, atajo de teclado, `#quick-actions`, `#action-pr` ni
  `#action-main`; que no aparecen avisos de cuenta/clave/repositorio; que no
  existen `#account-key`, `#account-slug` ni `#account-repo`; que sí existen
  `#user-role`, el selector de rol en cada fila de usuario y `#repo-select` en el
  chat; y que no hay desbordamiento horizontal en móvil.
- Bienvenida: sin sesión la raíz redirige a `login.html`; tras entrar, la
  bienvenida pide el modelo activo de `mt_models`, muestra el póster elegido si
  existe, el primer mensaje fijo y el botón **Comenzar** grande. Con sesión, monitor
  va a `monitoreo.html`, superadmin sin cuenta a Configuración y dev/admin a
  `chat.html`. Se prueba la selección de calidad (alta/media/baja y móvil), el
  póster guardado en Configuración, el modo de equipo muy limitado (póster y
  **Ver en 3D** sin cargar el modelo solo), service worker, sin desbordamiento en
  móvil y rotación sin zoom.
- Modelos comprimidos y empaquetado: un `.glb` con Draco se acepta sin error, se
  sube una sola vez y las tres versiones apuntan al mismo archivo; un `.gltf` sin
  comprimir sigue generando tres versiones; una textura ausente avisa y no
  bloquea; un `.bin` ausente sí bloquea con el nombre del archivo; el botón de
  quitar de la lista elimina ese archivo; **Quitar** borra la ficha y avisa
  distinto si la función de borrado responde. El visor carga un GLB con Draco
  pidiendo `assets/js/vendor/draco/draco_wasm_wrapper.js` y
  `draco_decoder.wasm` sin tocar ninguna CDN.

El arnés vive en `/tmp/menutech-ui` (no se versiona). Sirve `/docs` con un
servidor estático, inyecta un Supabase falso, intercepta Cloudinary y ejecuta
Chromium con `puppeteer-core`. Comando:

```bash
cd /tmp/menutech-ui
node test.mjs
```

Comprueba la bienvenida en la raíz con póster y modelo, el acceso sin sesión,
chat con paneles flotantes, creación de objetivos y póster en Configuración,
aprobación de objetivos e ideas en `monitoreo.html`, reporte de actividad con
filtro individual, permisos de admin/monitor, redirección del monitor,
modo de equipo muy limitado, móvil sin
desbordamiento y las rutas nuevas.

## Puesta en marcha

1. Ejecutar `001_menutech_multiuser.sql`, `002_menutech_account_config.sql`,
   `003_menutech_admin_readonly.sql`, `004_menutech_roles_monitor.sql`,
   `005_menutech_objectives.sql`, `006_menutech_objective_repo.sql`,
   `007_menutech_models.sql`, `008_menutech_diagnose.sql`,
   `009_menutech_public_model.sql`, `010_menutech_poster.sql`,
   `011_menutech_activity.sql`, `012_menutech_delete_conversations.sql`,
   `013_menutech_git_provider.sql`, `014_menutech_restaurants.sql` y
   `015_menutech_cleanup_accounts.sql`.
2. Crear el primer perfil de administración con `bootstrap.example.sql` (o la copia
   local gitignored). La plantilla ya no crea usuarios ni cuentas de ejemplo.
3. Desplegar `manage-users` y crear usuarios desde Configuración con su rol. Al
   crear un `dev` aparece su ficha automáticamente. Desplegar también
   `delete-asset` con los secretos `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` y
   `CLOUDINARY_API_SECRET` para que **Quitar** borre los archivos del modelo.
4. En Configuración, completar la tarjeta de cada dev: nombre de la tarjeta, cuenta
   de repositorios, clave y pulsar **Guardar clave**. La principal del superadmin ya
   existe.
5. Conectar la cuenta de repositorios dentro de cada cuenta interna. En
   Configuración se puede fijar un repositorio por defecto; en el chat cada persona
   elige el suyo.
6. En `docs/assets/js/config.js`, rellenar `cloudinary.cloudName` y
   `cloudinary.uploadPreset` con una preset **sin firma** que permita archivos sin
   formato y la carpeta `menutech/modelos`. No hace falta pegar la API key ni el
   secreto.
7. En Configuración, sección **Modelo de bienvenida**, arrastrar el `.gltf` con su
   `.bin` y sus texturas `.png`, o un `.glb`. Al terminar, activar el modelo y,
   si hace falta, elegir un **Póster 2D** para la carga. La bienvenida lo usará en
   la siguiente visita.
8. En Configuración, sección **Objetivos**, escribir el primer objetivo, elegir
   devs y, si hace falta, pegar el enlace del repositorio. En `monitoreo.html` el
   superadmin aprueba o devuelve objetivos e ideas. El panel **Ideas** queda a la
   derecha del chat para el resto del equipo. Admin y monitor solo ven la revisión.

Detalle completo en `supabase/README.md`.
