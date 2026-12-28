# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Chat estático (`docs/`) sobre **OpenHands Cloud** y tablero visual de objetivos e
ideas. El frontend es HTML/CSS/JS; Supabase aporta Auth, Postgres con RLS y Vault
para las claves. Se publica con GitHub Pages desde `/docs`.

Decisión actual: multiusuario con Supabase y páginas separadas. No hay servidor
propio; la única pieza server-side es la Edge Function opcional `manage-users`, que
usa la service role para crear, editar y eliminar usuarios sin exponerla.
`create-user` se conserva como respaldo.

## Permisos

La base conserva perfiles internos para RLS, pero **la interfaz solo muestra el
rol en Configuración y solo para el superadmin**. Reglas visibles:

- El superadmin ve todas las cuentas, todos los perfiles, el espejo y entra en
  Configuración.
- Un `dev` ve solo su cuenta, su chat y los objetivos que tenga asignados; puede
  cambiar de repositorio entre los de su cuenta de repositorios.
- Un perfil `admin` ve las cuentas de `dev`, su espejo y todos los objetivos,
  sin poder usar cuentas ni obtener claves.
- `monitor` solo entra al reporte de objetivos: no ve chats, cuentas, claves ni
  ideas. Su interfaz es únicamente `objetivos.html` en modo lectura.
- Todos los perfiles activos excepto `monitor` pueden proponer ideas. Solo el
  superadmin crea objetivos, los asigna y aprueba o devuelve el trabajo.

## Estructura

```text
docs/index.html                 chat
docs/login.html                 acceso
docs/objetivos.html             objetivos, ideas y reporte
docs/configuracion.html         administración (usuarios y cuentas)
docs/assets/styles.css          tema claro con naranjas (#f97316)
docs/assets/js/core.js          Supabase, auth, RLS, Vault, OhClient, formato
docs/assets/js/login.js         lógica del login
docs/assets/js/chat.js          chat limpio y espejo
docs/assets/js/objetivos.js     tablero, ideas y reporte por rol
docs/assets/js/configuracion.js usuarios y cuentas
docs/assets/js/util.js          escapeHtml, el, toast, relativeTime
docs/assets/js/config.js        URL y anon key de Supabase
docs/assets/js/vendor/supabase.js
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
supabase/migrations/004_menutech_roles_monitor.sql
supabase/migrations/005_menutech_objectives.sql
supabase/functions/create-user/index.ts
supabase/functions/manage-users/index.ts
supabase/seed.example.sql
supabase/bootstrap.example.sql    plantilla visible (sin correo real)
supabase/bootstrap.local.sql      local, gitignored (correo real)
supabase/README.md
```

No hay `docs/assets/js/app.js`: se dividió en `core.js` + páginas.

## Modelo de datos

- `mt_profiles(id, email, display_name, role, is_active)`; `id` referencia
  `auth.users`. `role` es interno (`superadmin`, `admin`, `dev`, `monitor`).
- `mt_openhands_accounts(id, label, slug, owner_id, base_url, vault_secret_name,
  github_login, default_repository, auto_main, is_active)`.
  `base_url` restringido a `https://app.all-hands.dev`.
- `mt_conversations(id, account_id, oh_conversation_id, title,
  execution_status, selected_repository, ...)`.
- `mt_messages(id, conversation_id, oh_event_id, role, body, ...)`.
- `mt_objectives(id, title, status, created_by, source_idea_id, created_at,
  updated_at, completed_at)`; `status` es `pendiente`, `en_revision` o
  `completado` y se deriva de las asignaciones.
- `mt_objective_assignees(objective_id, profile_id, status, submitted_at,
  reviewed_at, reviewed_by, updated_at)`; una fila por dev asignado.
- `mt_objective_events(id, objective_id, profile_id, assignee_id, kind,
  created_at)`; bitácora de `creado`, `asignado`, `enviado`, `aprobado` y
  `devuelto`.
- `mt_ideas(id, author_id, body, status, objective_id, created_at, updated_at)`;
  `status` es `nueva`, `objetivo` o `descartada`.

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
- `mt_create_objective(title, assignees, idea_id)`: solo superadmin; crea el
  objetivo, asigna devs activos y, si viene de una idea, la marca como objetivo.
- Triggers: `mt_guard_assignee_changes` impide que un dev cambie la fila de otra
  persona o se apruebe solo; `mt_touch_assignee` guarda fechas;
  `mt_sync_objective` recalcula el estado global; `mt_log_objective_event` escribe
  la bitácora.

## Flujo

1. `login.html` autentica por correo/contraseña y redirige a `index.html`
   (o a `configuracion.html` si el administrador aún no tiene cuentas). Un
   `monitor` va siempre a `objetivos.html`.
2. `index.html` asegura el perfil y carga solo las cuentas visibles por RLS.
3. Al abrir una cuenta usable, pide la clave a `mt_account_key` con un cargador
   cacheado. El chat abre siempre la cuenta principal del superadmin (etiqueta con
   “principal” o la primera); no consulta el estado de claves de todas las cuentas.
4. El chat carga repositorios e historial en paralelo y muestra un selector de
   repositorio. Configuración solo puede fijar un `default_repository` opcional; el
   usuario puede cambiarlo. La conversación usa el repositorio elegido en
   `selected_repository`.
5. El perfil `admin` no pide clave; lee `mt_conversations`/`mt_messages` como espejo.
6. El navegador del usuario sincroniza un espejo limpio de mensajes para que el
   perfil `admin` vea la actividad sin recibir la clave.
7. Configuración tiene dos secciones: **Usuarios** (alta con rol; editar nombre,
   correo o contraseña; cambiar rol; desconectar/reconectar; eliminar) y **Cuentas**
   (3 tarjetas; sin formulario de alta). La lista de usuarios y sus acciones solo
   existen para el superadmin. Cada tarjeta tiene usuario asignado, cuenta de
   repositorios, clave, repositorio por defecto y modo automático. La principal se
   marca con una etiqueta y no se puede desasignar. Las secundarias sin dueño
   muestran **Sin asignar** en lugar del nombre del superadmin. La clave se pega en
   la tarjeta y se guarda con `mt_set_secret`; no hay SQL visible.
8. El chat no tiene botones de PR ni de main. El asistente trabaja, resume y
   pregunta en la conversación si se quiere preparar la propuesta de cambios. El
   modo automático añade `system_message_suffix` para push directo a la rama
   principal. El interruptor automático es solo para superadmin y empieza apagado.
9. `objetivos.html` es el tablero visual. El superadmin escribe el objetivo y
   elige uno o varios devs con chips de avatar. Cada dev ve solo sus objetivos y
   los de sus compañeros de asignación. Al terminar, pulsa **Enviar a revisión**;
   el superadmin **Aprueba** o **Devuelve**. Cuando todas las personas de un
   objetivo están completas, el objetivo se tacha y se anima.
10. El superadmin también puede aprobar directamente desde la tarjeta y borrar
    objetivos. Admin y monitor solo observan. El reporte del monitor muestra
    fechas, persona, objetivo, estado, tiempo, avance por persona y actividad.
11. Cualquier perfil activo excepto `monitor` puede escribir ideas en
    `objetivos.html`. El superadmin puede convertir una idea en objetivo: el texto
    pasa al formulario, elige devs y al crear queda enlazada la idea. También
    puede descartarla o eliminarla; cada autor puede borrar su propia idea nueva.
12. `objetivos.html` refresca cada 20 s y al volver a la pestaña, pero no vuelve a
    pintar si los datos no cambiaron. Ese detalle evita que las animaciones de
    entrada se repitan en cada sondeo.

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

- No volver a guardar claves de cuentas en `localStorage` ni mostrarlas después.
  Se pegan en Configuración y se envían a `mt_set_secret` (Vault).
- No mostrar “Vault”, SQL ni nombres internos de secretos en la interfaz. El campo
  se llama **Clave de la cuenta**.
- Los textos fijos de la interfaz no muestran marcas ni nombres de productos: nada
  de OpenHands, GitHub ni Supabase en títulos, etiquetas, ayudas, errores o enlaces.
  Los identificadores internos del código y la base sí pueden conservarlos. Usar
  `cleanBrandText()` para etiquetas, títulos y errores de interfaz.
- Los mensajes generados por el asistente sí pueden nombrar servicios concretos
  cuando el cambio lo requiera (por ejemplo, Supabase, Cloudinary o GitHub). El
  único saneado de esos mensajes es cambiar el nombre de la plataforma del
  asistente por “el asistente” con `cleanAssistantText()`.
- El chat no tiene bienvenida, sugerencias, botones rápidos, atajos visibles ni
  avisos de “sin cuenta”, “sin clave”, “sin repositorio” o “abre Configuración”.
  Solo el selector de cuenta/repositorio y el compositor. Si falta algo, se
  deshabilita el envío sin mostrar un aviso.
- No mostrar roles, slugs, IDs internos, rutas absolutas ni terminal en la
  interfaz. La única excepción es el selector de rol de Configuración, visible solo
  para el superadmin. La cuenta se muestra por `label`; el nombre del repositorio
  sí aparece en el selector del chat.
- El chat muestra todos los repositorios de la cuenta y recuerda el último por
  cuenta. `default_repository` es solo el valor inicial opcional.
- No usar `user_metadata` para autorizar; el rol vive en `mt_profiles`.
- No dar a `admin` ni a `monitor` acceso a `mt_account_key`.
- `monitor` no entra al chat ni ve cuentas, claves o ideas. Si se abre
  `index.html`, el chat lo redirige a `objetivos.html`.
- Solo el superadmin crea objetivos, los asigna y aprueba o devuelve. Un dev solo
  puede cambiar el estado de su propia asignación entre `pendiente` y
  `en_revision`; nunca puede aprobarse.
- Admin y monitor ven los objetivos, pero no escriben en ellos. `monitor` ve además
  el reporte completo con fechas, persona, estado, tiempo y actividad.
- Las ideas las puede proponer cualquier perfil activo excepto `monitor`. Solo el
  superadmin las convierte en objetivo o las descarta; el autor puede borrar su
  idea mientras siga `nueva`.
- La interfaz de objetivos es visual: tarjetas, avatares, anillos de avance,
  tachado y animaciones. No añadir párrafos explicativos ni tutoriales; las
  etiquetas cortas (`Pendiente`, `En revisión`, `Completado`) sí son válidas.
- La seguridad de objetivos e ideas está en RLS y en `mt_guard_assignee_changes`;
  no confiar en ocultar botones en el HTML.
- No tocar tablas existentes del proyecto Supabase. Todo lo nuevo usa `mt_`.
- No cambiar `base_url` a un dominio arbitrario sin actualizar la restricción.
- La service role solo vive en las Edge Functions; nunca en `docs/`.
- No crear usuarios desde el navegador con la anon key: no es posible de forma
  segura. Usa `manage-users` o Authentication. `create-user` queda como respaldo.
- No permitir que el superadmin se elimine, se desconecte o se quite el acceso a sí
  mismo; la migración 004 además impide dejar el sistema sin un superadmin activo.
- Un usuario con cuentas asignadas no se elimina hasta reasignarlas.
- Interfaz y textos en español, tema claro con naranja.
- El chat solo pinta `MessageEvent` de usuario/asistente. Ocultar `ActionEvent`,
  `ObservationEvent`, terminal, bloques de código, rutas absolutas y errores crudos.
- Si hay respuesta del asistente, no mostrar `ErrorEvent` transitorios. Si no la
  hay, traducir el error a un consejo accionable sin marcas (saldo, conexión,
  rama, clave).
- El sufijo del sistema debe pedir tono natural: decir qué revisará, resumir qué
  hizo y, si el modo automático está apagado, preguntar si se prepara el PR. Puede
  nombrar servicios concretos si el cambio los requiere, pero no debe presentarse
  con el nombre de la plataforma del asistente.
- Eventos: ordenar por `timestamp`; deduplicar por `id`.

## Verificación

`node`/`deno` no ejecutan DOM. Se prueba con Chromium + `puppeteer-core` contra un
servidor local que simula Supabase y OpenHands:

- `config.js` se intercepta para apuntar a `http://127.0.0.1:12001`.
- Supabase falso: auth, `mt_profiles`, `mt_openhands_accounts`, espejo, RPC de
  Vault y Edge Function `manage-users` (con respaldo `create-user`).
- OpenHands falso: `users/me`, repositorios, conversaciones, start-tasks, eventos y
  send-message.
- Escenarios: superadmin (3 tarjetas sin alta, principal, asignar usuario/cuenta
  de repositorios, clave, switch auto, chat con repositorio, alta con rol, cambio
  de rol, editar, desconectar/reconectar y eliminar), usuario normal (solo su
  cuenta, selector de repositorio, sin Configuración), admin (espejo, sin
  composer), login, móvil.
- Objetivos: superadmin crea con chips de dev, convierte ideas, aprueba y las
  tarjetas se tachan; dev ve solo sus objetivos y envía a revisión; admin ve el
  tablero sin acciones; monitor ve solo el reporte, sin chat ni ideas; móvil sin
  desbordamiento horizontal y el reporte se apila en tarjetas.
- La base se prueba con PostgreSQL real y stubs de `auth`/`vault`: RLS por rol,
  `mt_create_objective`, transiciones de estado, eventos y borrado. El script vive
  en `/tmp/mtpgt` (no se versiona) y debe terminar con `ALL TESTS PASSED`.
- Comprobar que el HTML visible no contiene `OpenHands`, `GitHub` ni `Supabase`; que
  no hay bienvenida, sugerencias, atajo de teclado, `#quick-actions`, `#action-pr`
  ni `#action-main`; que no aparecen avisos de cuenta/clave/repositorio; que no
  existen `#account-key`, `#account-slug` ni `#account-repo`; que sí existen
  `#user-role`, el selector de rol en cada fila de usuario y `#repo-select` en el
  chat; y que no hay desbordamiento horizontal en móvil.

El arnés vive en `/tmp/menutech-test` (no se versiona). Comando:

```bash
cd /tmp/menutech-test
node server.mjs &
node test.mjs
```

## Puesta en marcha

1. Ejecutar `001_menutech_multiuser.sql`, `002_menutech_account_config.sql`,
   `003_menutech_admin_readonly.sql`, `004_menutech_roles_monitor.sql` y
   `005_menutech_objectives.sql`.
2. Crear el primer perfil de administración con `bootstrap.example.sql` (o la copia
   local gitignored). La plantilla ya no crea usuarios ni cuentas de ejemplo.
3. Desplegar `manage-users` y crear usuarios desde Configuración con su rol, o
   crearlos desde Authentication.
4. En Configuración, asignar usuario y cuenta de repositorios en cada cuenta,
   pegar la clave y pulsar **Guardar clave**. No hay botón de alta: las cuentas ya
   deben existir.
5. Conectar la cuenta de repositorios dentro de cada cuenta interna. En
   Configuración se puede fijar un repositorio por defecto; en el chat cada persona
   elige el suyo.
6. Entrar en **Objetivos** como superadmin, escribir el primer objetivo y asignarlo
   a uno o varios devs. Las ideas las puede proponer el resto del equipo; el
   superadmin las convierte en objetivos. El `monitor` solo verá el reporte.

Detalle completo en `supabase/README.md`.
