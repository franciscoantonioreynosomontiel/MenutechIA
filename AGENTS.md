# AGENTS.md

Memoria del repositorio para futuras sesiones.

## Qué es

Página estática (`docs/`) que da un chat propio sobre **OpenHands Cloud**.
Decisión del usuario: **sin backend, sin Supabase, sin permisos** por ahora.
Solo HTML, CSS y JS, publicado con GitHub Pages desde `/docs`.

Flujo: el usuario pega su API key, elige cuenta de GitHub y repositorio, y la
página llama a la API V1 de OpenHands directamente desde el navegador
(`access-control-allow-origin: *` verificado).

El chat es limpio: solo se pintan `MessageEvent` de usuario y asistente. Los
`ActionEvent`, `ObservationEvent`, salidas de terminal, bloques de código y
rutas absolutas (`/workspace/...`) no se muestran.

## Estructura

```
docs/index.html          chat (todo el flujo vive aquí)
docs/assets/styles.css   tema claro con naranjas (#f97316)
docs/assets/js/app.js    cliente OpenHands: conversaciones, eventos, envío
docs/assets/js/util.js   escapeHtml, el, toast, relativeTime
docs/assets/js/config.js nombre, color, logo, servidor
```

## Endpoints usados

- `GET /api/v1/users/me`
- `GET /api/v1/users/git-info`
- `GET /api/v1/git/repositories/search?provider=github&limit=100`
- `GET /api/v1/app-conversations/search?limit=20`
- `POST /api/v1/app-conversations` (`initial_message`, `selected_repository`)
- `GET /api/v1/app-conversations/start-tasks?ids=…` (estados WORKING…READY/ERROR)
- `GET /api/v1/app-conversations?ids=…` (`execution_status`, `conversation_ui_url`)
- `GET /api/v1/conversation/{id}/events/search?limit=100`
- `POST /api/v1/app-conversations/{id}/send-message`

`POST /api/v1/app-conversations` acepta `system_message_suffix`. Se usa para
dos modos, guardados en `localStorage` como `menutech.oh.autopush`:

- Apagado (por defecto): el asistente deja los cambios y espera. El usuario pide
  el Pull Request con el botón `Crear Pull Request` (envía un mensaje normal).
- Encendido: al terminar, el asistente hace commit y `git push` a la rama
  principal (`main`/`master`), sin crear Pull Request.

No se envía rama: OpenHands la gestiona según el modo.

## Reglas

- No añadir Supabase, login, roles ni base de datos sin que lo pida el usuario.
- Interfaz y textos en español, tema claro con naranja.
- La clave de API solo en `localStorage`; nunca en el repositorio ni en el código.
- Eventos: `MessageEvent` (mensaje), `ActionEvent` (herramienta), `ObservationEvent`
  (resultado), `ErrorEvent`. Ordenar por `timestamp`; deduplicar por `id`.
  Solo se renderizan mensajes de usuario/asistente; el resto es ruido interno.
- No mostrar rutas absolutas ni código en las respuestas del asistente. El
  `system_message_suffix` pide respuestas naturales y el cliente limpia residuos.

## Verificación

`deno`/`node` no ejecutan DOM: se prueba con Chromium + `puppeteer-core`
interceptando un servidor simulado de la API (auth, git-info, repositorios,
start-tasks, eventos, send-message). Comprobar: conectar clave, listar repos,
crear conversación con `selected_repository` y `system_message_suffix`, que el
chat no muestre pasos ni rutas, el switch de publicación automática y los
botones `Crear Pull Request` / `Publicar en main`.
