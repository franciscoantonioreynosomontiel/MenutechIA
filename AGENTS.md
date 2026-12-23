# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Chat estático (`docs/`) sobre **OpenHands Cloud** para un equipo con 3 cuentas:
superadmin, admins y devs. El frontend es HTML/CSS/JS; Supabase aporta Auth,
Postgres con RLS y Vault para las claves. Se publica con GitHub Pages desde
`/docs`.

Decisión actual: multiusuario con Supabase, sin servidor propio ni Edge Functions.
Las claves de OpenHands viven cifradas en Supabase Vault, nunca en `localStorage`.

## Roles

- `superadmin`: ve y usa las 3 cuentas, gestiona roles y claves.
- `admin`: ve la actividad de los devs en solo lectura. No ve la cuenta del
  superadmin y no puede obtener claves.
- `dev`: solo su cuenta, sus repositorios y sus conversaciones.

## Estructura

```text
docs/index.html                 login, barra lateral, chat y configuración
docs/assets/styles.css          tema claro con naranjas (#f97316)
docs/assets/js/app.js           sesión, roles, cuentas, chat, espejo
docs/assets/js/util.js          escapeHtml, el, toast, relativeTime
docs/assets/js/config.js        URL y anon key de Supabase
docs/assets/js/vendor/supabase.js
supabase/migrations/001_menutech_multiuser.sql
supabase/seed.example.sql
supabase/README.md
```

## Modelo de datos

- `mt_profiles(id, email, display_name, role)`; `id` referencia `auth.users`.
- `mt_openhands_accounts(id, label, owner_id, base_url, vault_secret_name,
  github_login, is_active)`. `base_url` restringido a `https://app.all-hands.dev`.
- `mt_conversations(id, account_id, oh_conversation_id, title,
  execution_status, selected_repository, ...)`.
- `mt_messages(id, conversation_id, oh_event_id, role, body, ...)`.

Funciones clave:

- `mt_current_role()`, `mt_is_superadmin()`, `mt_is_admin()`.
- `mt_can_view_account(account_id)`: dueño, superadmin o admin si el dueño es dev.
- `mt_can_use_account(account_id)`: dueño o superadmin; **admin nunca**.
- `mt_account_key(account_id)`: lee la clave de Vault solo si `mt_can_use_account`.
- `mt_set_secret(nombre, clave)`: solo superadmin.

## Flujo

1. Supabase Auth autentica por correo/contraseña.
2. El frontend asegura el perfil, carga perfiles y cuentas visibles por RLS.
3. Dev/superadmin: pide la clave a `mt_account_key` y llama a OpenHands
   directamente con `Authorization: Bearer <key>`.
4. Admin: no pide clave; lee `mt_conversations`/`mt_messages` en solo lectura.
5. El navegador del dev sincroniza un espejo limpio de mensajes para que el admin
   vea la actividad sin recibir la clave.
6. Al terminar, `Crear Pull Request` o `Publicar en main` envían un mensaje normal.
   El switch de configuración añade `system_message_suffix` para push a main.

## Endpoints de OpenHands

- `GET /api/v1/users/me`
- `GET /api/v1/users/git-info`
- `GET /api/v1/git/repositories/search?provider=github&limit=100`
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
- Interfaz y textos en español, tema claro con naranja.
- El chat solo pinta `MessageEvent` de usuario/asistente. Ocultar `ActionEvent`,
  `ObservationEvent`, terminal, bloques de código, rutas absolutas y errores crudos.
- Si hay respuesta del asistente, no mostrar `ErrorEvent` transitorios. Si no la
  hay, traducir el error a un consejo accionable (crédito, GitHub, rama, clave).
- Eventos: ordenar por `timestamp`; deduplicar por `id`.
- La anon key de Supabase es pública; la service_role nunca va al frontend.

## Verificación

`node`/`deno` no ejecutan DOM. Se prueba con Chromium + `puppeteer-core`:

- Un servidor simulado de OpenHands en el puerto 12001 con 3 claves.
- Un cliente Supabase falso inyectado con `window.__MENUTECH_SUPABASE__` que simula
  RLS, Vault y el espejo.
- Escenarios: superadmin (3 cuentas, usuarios/claves, cambio de rol), dev (solo su
  cuenta, sin settings de admin), admin (solo devs, solo lectura, sin claves) y
  login por correo/contraseña.
- Comprobar chat limpio, `selected_repository`, `system_message_suffix` en ambos
  modos, espejo sincronizado y que el admin nunca llame a `mt_account_key`.

## Puesta en marcha

1. Ejecutar `supabase/migrations/001_menutech_multiuser.sql` en SQL Editor.
2. Crear usuarios en Authentication.
3. Ajustar correos en `supabase/seed.example.sql` y ejecutarlo.
4. Entrar como superadmin y guardar las 3 claves en Configuración.
5. Conectar GitHub en cada cuenta de OpenHands.

Detalle completo en `supabase/README.md`.
