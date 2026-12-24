# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Chat estático (`docs/`) sobre **OpenHands Cloud** para un equipo con 3 cuentas:
superadmin, admins y devs. El frontend es HTML/CSS/JS; Supabase aporta Auth,
Postgres con RLS y Vault para las claves. Se publica con GitHub Pages desde
`/docs`.

Decisión actual: multiusuario con Supabase y páginas separadas. No hay servidor
propio; la única pieza server-side es la Edge Function opcional
`admin-create-user`, que usa la service role para crear usuarios sin exponerla.

## Roles

- `superadmin`: ve y usa las 3 cuentas, gestiona usuarios, roles, cuentas, repos,
  claves y modo automático.
- `admin`: ve la actividad de los devs en solo lectura. No ve la cuenta del
  superadmin, no puede entrar en Configuración y no puede obtener claves.
- `dev`: solo su cuenta y su chat. No ve rutas ni repositorios.

## Estructura

```text
docs/index.html                 chat
docs/login.html                 acceso
docs/configuracion.html         superadmin
docs/assets/styles.css          tema claro con naranjas (#f97316)
docs/assets/js/core.js          Supabase, auth, RLS, Vault, OhClient, formato
docs/assets/js/login.js         lógica del login
docs/assets/js/chat.js          chat por rol y espejo
docs/assets/js/configuracion.js usuarios, cuentas, repos, claves y auto
docs/assets/js/util.js          escapeHtml, el, toast, relativeTime
docs/assets/js/config.js        URL y anon key de Supabase
docs/assets/js/vendor/supabase.js
supabase/migrations/001_menutech_multiuser.sql
supabase/migrations/002_menutech_account_config.sql
supabase/migrations/003_menutech_admin_readonly.sql
supabase/functions/admin-create-user/index.ts
supabase/seed.example.sql
supabase/bootstrap.example.sql    plantilla visible (sin correo real)
supabase/bootstrap.local.sql      local, gitignored (correo real)
supabase/README.md
```

No hay `docs/assets/js/app.js`: se dividió en `core.js` + páginas.

## Modelo de datos

- `mt_profiles(id, email, display_name, role)`; `id` referencia `auth.users`.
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
   (o a `configuracion.html` si el superadmin aún no tiene cuentas).
2. `index.html` asegura el perfil y carga solo las cuentas visibles por RLS.
3. Dev/superadmin: pide la clave a `mt_account_key` y llama a OpenHands
   directamente con `Authorization: Bearer <key>`.
4. Admin: no pide clave; lee `mt_conversations`/`mt_messages` en solo lectura.
5. El navegador del dev sincroniza un espejo limpio de mensajes para que el admin
   vea la actividad sin recibir la clave.
6. El repositorio y el modo automático salen de la cuenta (`default_repository`,
   `auto_main`), configurados en `configuracion.html`. El chat no muestra ni pide
   repositorios.
7. Al terminar, `Crear Pull Request` o `Publicar en main` envían un mensaje normal.
   El modo automático añade `system_message_suffix` para push a main.

## Endpoints de OpenHands

- `GET /api/v1/users/me`
- `GET /api/v1/users/git-info` (solo Configuración)
- `GET /api/v1/git/repositories/search?provider=github&limit=100` (solo Configuración)
- `GET /api/v1/app-conversations/search?limit=20`
- `POST /api/v1/app-conversations` (`initial_message`, `selected_repository`,
  `system_message_suffix`)
- `GET /api/v1/app-conversations/start-tasks?ids=…`
- `GET /api/v1/app-conversations?ids=…`
- `GET /api/v1/conversation/{id}/events/search?limit=100`
- `POST /api/v1/app-conversations/{id}/send-message`

## Reglas

- No volver a guardar claves de OpenHands en `localStorage` ni en una tabla
  legible por el cliente. Deben ir a Vault.
- No usar `user_metadata` para autorizar; el rol vive en `mt_profiles`.
- No dar a los admins acceso a `mt_account_key`. Su solo lectura depende de eso.
- No tocar tablas existentes del proyecto Supabase. Todo lo nuevo usa `mt_`.
- No cambiar `base_url` a un dominio arbitrario sin actualizar la restricción.
- La service role solo vive en la Edge Function; nunca en `docs/`.
- No crear usuarios desde el navegador con la anon key: no es posible de forma
  segura. Usa la Edge Function o Authentication.
- Interfaz y textos en español, tema claro con naranja.
- El chat solo pinta `MessageEvent` de usuario/asistente. Ocultar `ActionEvent`,
  `ObservationEvent`, terminal, bloques de código, rutas absolutas y errores crudos.
- Si hay respuesta del asistente, no mostrar `ErrorEvent` transitorios. Si no la
  hay, traducir el error a un consejo accionable (crédito, GitHub, rama, clave).
- Eventos: ordenar por `timestamp`; deduplicar por `id`.
- El identificador visible de una cuenta es `slug` (`dev1`, `dev2`). La clave y
  `vault_secret_name` no se muestran en el chat.

## Verificación

`node`/`deno` no ejecutan DOM. Se prueba con Chromium + `puppeteer-core`:

- Servidor simulado de OpenHands en el puerto 12001 con 3 claves.
- Cliente Supabase falso inyectado con `window.__MENUTECH_SUPABASE__` que simula
  RLS, Vault, perfiles, cuentas y espejo. Persiste el estado en `sessionStorage`
  para sobrevivir a la navegación entre páginas.
- Escenarios: superadmin (3 cuentas, Configuración, crear usuario, crear cuenta,
  cargar repos, cambiar rol), dev (solo su cuenta, sin Configuración), admin
  (solo devs, solo lectura, sin claves, Configuración bloqueada), login con error
  y acierto, y modo automático.
- Comprobar chat limpio, `selected_repository`, `system_message_suffix` en ambos
  modos, espejo sincronizado y que el admin nunca llame a `mt_account_key`.

Comandos usados:

```bash
cd /tmp/menutech-test
node test.mjs
node sql-test.mjs
```

## Puesta en marcha

1. Ejecutar `001_menutech_multiuser.sql`, `002_menutech_account_config.sql` y `003_menutech_admin_readonly.sql`.
2. Crear usuarios: desde Configuración con `admin-create-user` desplegada, o desde
   Authentication + `seed.example.sql`.
3. Para el primer superadmin, editar `seed.example.sql` o ejecutar
   `bootstrap.local.sql` (local, gitignored).
4. Entrar como superadmin, crear/editar cuentas, guardar claves, asignar usuario,
   elegir repositorio y modo automático.
5. Conectar GitHub dentro de cada cuenta de OpenHands.

Detalle completo en `supabase/README.md`.
