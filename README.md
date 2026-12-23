# MenutechIA

Plataforma privada de desarrollo: un administrador conecta cuentas de GitHub,
repositorios y developers; cada developer conversa con OpenHands desde su chat y
recibe Pull Requests que solo el administrador fusiona.

- **Frontend**: HTML5 + CSS3 + JavaScript vanilla, publicado con GitHub Pages
  desde la carpeta `docs/`.
- **Datos y autenticación**: Supabase (Auth, Postgres, RLS, Realtime).
- **Operaciones privilegiadas**: Edge Functions de Supabase (GitHub App, altas de
  usuarios, ajustes, disparo de tareas).
- **Ejecución del agente**: GitHub Actions en el repositorio de trabajo, que
  ejecuta OpenHands y abre el Pull Request.

No hay servidor Node, ni Docker, ni proceso que mantener: solo GitHub Pages y
Supabase.

## Probar OpenHands ya (sin permisos)

`docs/openhands.html` es un chat que habla **directamente** con la API V1 de
OpenHands Cloud (`https://app.all-hands.dev`). No usa Supabase, ni login, ni base
de datos: la clave de API se pega en el navegador y se guarda en `localStorage`.

1. Abre `https://usuario.github.io/MenutechIA/openhands.html`.
2. Pega tu clave de API de OpenHands (Settings → API Keys).
3. Conecta tu cuenta de GitHub en OpenHands y elige el repositorio en la lista.
   No hay que escribir ramas: la rama y el Pull Request los crea OpenHands.
4. Escribe la instrucción y observa acciones, terminal y respuesta del agente.

Se apoya en estos endpoints (verificados contra el esquema OpenAPI del servidor):

| Uso | Endpoint |
|---|---|
| Cuenta | `GET /api/v1/users/me` |
| Cuenta de GitHub | `GET /api/v1/users/git-info` |
| Repositorios | `GET /api/v1/git/repositories/search?provider=github` |
| Historial | `GET /api/v1/app-conversations/search` |
| Crear conversación | `POST /api/v1/app-conversations` |
| Progreso del sandbox | `GET /api/v1/app-conversations/start-tasks?ids=` |
| Estado de la conversación | `GET /api/v1/app-conversations?ids=` |
| Mensajes y eventos | `GET /api/v1/conversation/{id}/events/search` |
| Enviar instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

El servidor de OpenHands permite CORS desde cualquier origen, por lo que la
llamada se hace desde el navegador sin intermediarios.

## Estructura

```
docs/                         Frontend publicado por GitHub Pages
  index.html                  Acceso (Supabase Auth)
  chat.html                   Espacio de trabajo del developer
  admin.html                  Panel administrativo
  assets/styles.css           Estilos
  assets/js/env.js            URL y anon key de Supabase (editar)
  assets/js/api.js            Cliente REST + Realtime + Edge Functions
  assets/js/auth.js           Sesión de Supabase
supabase/
  schema.sql                  Tablas, RLS, Realtime (pegar en SQL Editor)
  promote-admin.sql           Convertir una cuenta en administrador
  functions/api/              Edge Function con la API privada
  functions/github-webhook/   Edge Function del webhook de la GitHub App
  templates/openhands-task.yml  Workflow para cada repositorio de trabajo
```

## Puesta en marcha

La guía detallada está en [`docs/SETUP.md`](docs/SETUP.md). Resumen:

1. **Tablas**: pega `supabase/schema.sql` en Supabase → SQL Editor → Run.
2. **Frontend**: edita `docs/assets/js/env.js` con la URL del proyecto y la anon key.
3. **Administrador**: crea el usuario en Authentication → Users y ejecuta
   `supabase/promote-admin.sql` con su correo.
4. **Edge Functions**: crea `api` y `github-webhook` pegando el contenido de
   `supabase/functions/*/index.ts` y añade los secretos de `.env.example`.
5. **GitHub App**: crea la App, apunta el webhook a la función `github-webhook`
   y la "Setup URL" a la función `api/github/callback`.
6. **GitHub Pages**: Settings → Pages → Branch `main`, carpeta `/docs`.
7. **Repositorios de trabajo**: copia `supabase/templates/openhands-task.yml`
   en `.github/workflows/` y añade el secreto `LLM_API_KEY`.

## Flujo

**Administrador**

1. Inicia sesión y entra al panel.
2. Conecta una o varias cuentas de GitHub (personales u organizaciones) con
   "Conectar cuenta": cada instalación queda registrada y sus repositorios se
   sincronizan automáticamente por webhook o con el botón "Sincronizar".
3. Crea developers (usuario + contraseña) y les asigna un repositorio.
4. Revisa los Pull Requests y fusiona desde GitHub.

**Developer**

1. Inicia sesión y entra directamente a su chat, con el repositorio asignado.
2. Escribe la instrucción. La plataforma dispara `repository_dispatch` al
   repositorio; GitHub Actions ejecuta OpenHands, hace commit, sube la rama y
   abre el Pull Request.
3. Ve el progreso en tiempo real (Supabase Realtime) y recibe el enlace del PR.
4. Puede abrir la URL de GitHub Pages configurada para ver el resultado.

## Seguridad

- **RLS** en todas las tablas: un developer solo ve su perfil, su repositorio
  asignado, sus conversaciones, sus eventos y sus Pull Requests.
- El repositorio de una conversación se **fuerza por trigger** a la asignación
  activa del developer: no se puede elegir otro desde el navegador.
- Un developer no puede cambiar su rol ni reactivarse (trigger de protección).
- Los eventos del agente los escribe la Edge Function con la `service_role` key;
  el navegador solo puede leerlos.
- Cada ejecución usa un `runner_token` propio de la conversación para reportar
  resultados; no se reutiliza entre conversaciones.
- Las credenciales (clave privada de la GitHub App, secreto del webhook) viven
  solo en los secretos de Supabase.
- El agente nunca hace `git push` ni abre PRs: eso lo hace el workflow con el
  token efímero de GitHub Actions.

## Límites conocidos

- GitHub Actions tarda en arrancar (1–3 min) y tiene un máximo de 6 h por job.
- El workflow usa el modelo configurado en `platform_settings` y necesita el
  secreto `LLM_API_KEY` en cada repositorio u organización.
- Si un repositorio no tiene el workflow, la tarea se marca como fallida y el
  chat muestra el error.
