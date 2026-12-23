# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Arquitectura (no cambiar sin acordarlo con el usuario)

- **Sin backend Node, sin Docker.** El usuario quiso explícitamente "solo HTML,
  CSS, JS y Supabase", y que el SQL se pegue a mano en Supabase.
- Frontend estático en `docs/` (GitHub Pages, *Deploy from a branch* → `/docs`).
  No hay bundler ni build: los archivos se publican tal cual.
- Datos y sesión: Supabase Auth + PostgREST + RLS + Realtime (cliente propio en
  `docs/assets/js/api.js`; Realtime usa `@supabase/supabase-js` desde jsDelivr).
- Operaciones privilegiadas: Edge Function `api` (GitHub App, usuarios, ajustes,
  disparo de tareas) y Edge Function `github-webhook`.
- Ejecución del agente: GitHub Actions en el repositorio de trabajo con
  `supabase/templates/openhands-task.yml`; el workflow reporta a
  `/functions/v1/api/conversations/:id/events` con `x-runner-token`.

## Modo prueba sin permisos

`docs/openhands.html` + `docs/assets/js/openhands.js` hablan directamente con
OpenHands Cloud (`/api/v1/app-conversations`, `start-tasks`, `events/search`,
`send-message`) usando una API key pegada por el usuario en `localStorage`.
Es la vía para "hacerlo funcionar" antes de RLS y login. No mezclar esta página
con el flujo con permisos (`chat.html`).

## Convenciones

- Todo el texto de interfaz y la documentación van en español.
- El backend antiguo usaba JSON camelCase; `api.js` mantiene esa forma hacia la
  UI (`conversationFromRow`, `eventFromRow`, etc.) para no tocar las vistas.
- Las rutas de `api()` imitan la API antigua (`/api/admin/...`,
  `/api/conversations/...`) y se resuelven en el navegador o en la Edge Function.
- SQL idempotente: `schema.sql` se puede reejecutar; usa `if not exists`,
  `drop policy if exists` y `on conflict`.

## Verificación

- SQL: aplicar `supabase/schema.sql` sobre Postgres 16 con stubs de `auth.users`,
  `auth.uid()`, roles `anon`/`authenticated` y publicación `supabase_realtime`.
- Edge Functions: `deno check` sobre `supabase/functions/*/index.ts`.
- Frontend: prueba con Chromium interceptando las llamadas a Supabase
  (auth, rest, functions) para validar login, panel y chat sin proyecto real.
- Workflow: `yaml.safe_load` + `bash -n` de cada bloque `run` + `py_compile`
  del script embebido del agente.
