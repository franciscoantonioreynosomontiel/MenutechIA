# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Chat estático (`docs/`) sobre **OpenHands Cloud**. El frontend es HTML/CSS/JS;
Supabase aporta Auth, Postgres con RLS y Vault para las claves. Se publica con
GitHub Pages desde `/docs`.

Decisión actual: multiusuario con Supabase y páginas separadas. No hay servidor
propio; la única pieza server-side es la Edge Function opcional `create-user`, que
usa la service role para crear usuarios sin exponerla.

## Permisos

La base conserva perfiles internos para RLS, pero **la interfaz no muestra
etiquetas de rol, slugs ni identificadores**. Reglas visibles:

- Quien administra ve todas las APIs y entra en Configuración.
- Cada usuario ve solo su API y su chat.
- Un perfil de solo lectura ve el espejo de conversaciones, sin poder usar APIs ni
  obtener claves.

## Estructura

```text
docs/index.html                 chat
docs/login.html                 acceso
docs/configuracion.html         administración (usuarios y APIs)
docs/assets/styles.css          tema claro con naranjas (#f97316)
docs/assets/js/core.js          Supabase, auth, RLS, Vault, OhClient, formato
docs/assets/js/login.js         lógica del login
docs/assets/js/chat.js          chat limpio y espejo
docs/assets/js/configuracion.js usuarios y APIs
docs/assets/js/util.js          escapeHtml, el, toast, relativeTime
docs/assets/js/config.js        URL y anon key de Supabase
docs/assets/js/vendor/supabase.js
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
supabase/functions/create-user/index.ts
supabase/seed.example.sql
supabase/bootstrap.example.sql    plantilla visible (sin correo real)
supabase/bootstrap.local.sql      local, gitignored (correo real)
supabase/README.md
```

No hay `docs/assets/js/app.js`: se dividió en `core.js` + páginas.

## Modelo de datos

- `mt_profiles(id, email, display_name, role)`; `id` referencia `auth.users`.
  `role` es interno (`superadmin`, `admin`, `dev`).
- `mt_openhands_accounts(id, label, slug, owner_id, base_url, vault_secret_name,
  github_login, default_repository, auto_main, is_active)`.
  `base_url` restringido a `https://app.all-hands.dev`.
- `mt_conversations(id, account_id, oh_conversation_id, title,
  execution_status, selected_repository, ...)`.
- `mt_messages(id, conversation_id, oh_event_id, role, body, ...)`.

Funciones clave:

- `mt_current_role()`, `mt_is_superadmin()`, `mt_is_admin()`.
- `mt_can_view_account(account_id)`: dueño, superadmin o admin si el dueño es dev.
- `mt_can_use_account(account_id)`: superadmin, o dueño con rol distinto de
  `admin`; **admin nunca**.
- `mt_account_key(account_id)`: lee la clave de Vault solo si `mt_can_use_account`.
- `mt_set_secret(nombre, clave)`: solo superadmin.
- `mt_account_has_key(account_id)`: booleano, sin devolver la clave.

## Flujo

1. `login.html` autentica por correo/contraseña y redirige a `index.html`
   (o a `configuracion.html` si el administrador aún no tiene APIs).
2. `index.html` asegura el perfil y carga solo las APIs visibles por RLS.
3. Al abrir una API usable, pide la clave a `mt_account_key` y valida con
   `GET /users/me`.
4. En Configuración se cargan los repositorios de la API y se guarda
   `default_repository`. El chat no muestra ni pide repositorios; usa ese valor en
   `selected_repository`.
5. El perfil de solo lectura no pide clave; lee `mt_conversations`/`mt_messages`.
6. El navegador del usuario sincroniza un espejo limpio de mensajes para que el
   perfil de solo lectura vea la actividad sin recibir la clave.
7. Configuración tiene dos secciones: **Usuarios** (nombre, correo, contraseña) y
   **APIs de OpenHands** (nombre, usuario asignado, repositorio, modo automático).
   No hay campo de API key: la tarjeta genera el nombre del secreto y un SQL para
   pegarlo en Supabase SQL Editor. Los repositorios se cargan desde la tarjeta.
8. Al terminar, `Crear Pull Request` o `Publicar en main` envían un mensaje normal.
   El modo automático añade `system_message_suffix` para push a main.

## Endpoints de OpenHands

- `GET /api/v1/users/me`
- `GET /api/v1/users/git-info`
- `GET /api/v1/git/repositories/search?provider=github&limit=100` (Configuración)
- `GET /api/v1/app-conversations/search?limit=20`
- `POST /api/v1/app-conversations` (`initial_message`, `selected_repository`,
  `system_message_suffix`)
- `GET /api/v1/app-conversations/start-tasks?ids=…`
- `GET /api/v1/app-conversations?ids=…`
- `GET /api/v1/conversation/{id}/events/search?limit=100`
- `POST /api/v1/app-conversations/{id}/send-message`

## Reglas

- No volver a guardar claves de OpenHands en `localStorage`, en un formulario ni en
  una tabla legible por el cliente. Deben ir a Vault.
- No pedir la API key en Configuración. Se guarda con el SQL que muestra la tarjeta
  o con `vault.create_secret`/`vault.update_secret`.
- No mostrar roles, slugs, IDs internos, rutas del repositorio ni terminal en la
  interfaz. La API se muestra por `label`.
- El chat no muestra ni pide repositorios. Se elige en Configuración y se guarda en
  `default_repository`.
- No usar `user_metadata` para autorizar; el rol vive en `mt_profiles`.
- No dar a los perfiles de solo lectura acceso a `mt_account_key`.
- No tocar tablas existentes del proyecto Supabase. Todo lo nuevo usa `mt_`.
- No cambiar `base_url` a un dominio arbitrario sin actualizar la restricción.
- La service role solo vive en la Edge Function; nunca en `docs/`.
- No crear usuarios desde el navegador con la anon key: no es posible de forma
  segura. Usa `create-user` o Authentication.
- Interfaz y textos en español, tema claro con naranja.
- El chat solo pinta `MessageEvent` de usuario/asistente. Ocultar `ActionEvent`,
  `ObservationEvent`, terminal, bloques de código, rutas absolutas y errores crudos.
- Si hay respuesta del asistente, no mostrar `ErrorEvent` transitorios. Si no la
  hay, traducir el error a un consejo accionable (crédito, GitHub, rama, clave).
- Eventos: ordenar por `timestamp`; deduplicar por `id`.

## Verificación

`node`/`deno` no ejecutan DOM. Se prueba con Chromium + `puppeteer-core` contra un
servidor local que simula Supabase y OpenHands:

- `config.js` se intercepta para apuntar a `http://127.0.0.1:12001`.
- Supabase falso: auth, `mt_profiles`, `mt_openhands_accounts`, espejo, RPC de
  Vault y Edge Function `create-user`.
- OpenHands falso: `users/me`, repositorios, conversaciones, start-tasks, eventos y
  send-message.
- Escenarios: administrador (todas las APIs, Configuración, crear usuario/API,
  cargar repositorios, switch auto), usuario normal (solo su API, sin
  Configuración), solo lectura (espejo, sin composer), login, móvil.
- Comprobar que el HTML visible no contiene `superadmin`, `admin`, `dev1` ni
  `dev2`; que no existen `#account-key`, `#account-slug`, `#account-repo`,
  `#user-role` ni `#repo-select`; y que no hay desbordamiento horizontal en móvil.

El arnés vive en `/tmp/menutech-test2` (no se versiona). Comando:

```bash
cd /tmp/menutech-test2
node server.mjs &
node test.mjs
```

## Puesta en marcha

1. Ejecutar `001_menutech_multiuser.sql`, `002_menutech_account_config.sql` y
   `003_menutech_admin_readonly.sql`.
2. Crear el primer perfil de administración con `bootstrap.example.sql` (o la copia
   local gitignored). La plantilla ya no crea usuarios ni APIs de ejemplo.
3. Crear usuarios desde Configuración con `create-user` desplegada, o desde
   Authentication.
4. Crear APIs en Configuración con nombres reales, asignar usuario, copiar el SQL
   de la clave y ejecutarlo en Supabase SQL Editor.
5. Conectar GitHub dentro de cada API de OpenHands. En Configuración, pulsar
   **Cargar repositorios** y elegir uno. El chat no muestra repositorios.

Detalle completo en `supabase/README.md`.
