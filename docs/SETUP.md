# Instalación paso a paso

Todo se hace desde la web de Supabase y de GitHub. No hace falta instalar nada.

---

## 1. Crear las tablas

1. Entra en el proyecto de Supabase.
2. **SQL Editor → New query**.
3. Abre `supabase/schema.sql`, copia **todo** el archivo, pégalo y pulsa **Run**.

El script es idempotente: si lo ejecutas otra vez no borra datos. Crea:

| Tabla | Para qué sirve |
|---|---|
| `profiles` | Usuarios de la plataforma y su rol (`admin` / `developer`) |
| `github_connections` | Una fila por instalación de la GitHub App |
| `repositories` | Repositorios autorizados de cada instalación |
| `developer_assignments` | Repositorio asignado a cada developer |
| `conversations` | Conversaciones del chat |
| `agent_events` | Mensajes y eventos del agente |
| `pull_requests` | Pull Requests generados |
| `platform_settings` | Nombre, colores, modelo, ajustes |
| `audit_log` | Traza de acciones administrativas |

También configura RLS, los triggers y añade las tablas a Realtime.

---

## 2. Configurar el frontend

Edita `docs/assets/js/env.js` y sustituye los valores:

```js
window.MENUTECH_CONFIG = {
  supabaseUrl: 'https://TU-PROYECTO.supabase.co',
  supabaseAnonKey: 'eyJhbGciOi...', // anon public key
  platformName: 'MenutechIA',
  accent: '#f97316',
  logoUrl: '',
};
```

Los dos primeros están en **Project Settings → API** (`Project URL` y `anon public`).
La anon key es pública por diseño: RLS limita qué puede leer cada usuario.

---

## 3. Crear el administrador

1. **Authentication → Users → Add user**.
   - Email: el del administrador.
   - Password: la que quieras.
   - Marca **Auto Confirm User**.
2. Abre `supabase/promote-admin.sql`, cambia `admin@tudominio.com` por ese correo
   y ejecútalo en el **SQL Editor**.

El trigger `on_auth_user_created` ya habrá creado su fila en `profiles`; el script
solo cambia el rol a `admin`.

---

## 4. Publicar las Edge Functions

Supabase → **Edge Functions → New function**.

### 4.1 Función `api`

- Nombre: `api`.
- Pega el contenido de `supabase/functions/api/index.ts`.
- Desactiva **Verify JWT** (la función valida el token ella misma contra Supabase).
- Deploy.

### 4.2 Función `github-webhook`

- Nombre: `github-webhook`.
- Pega el contenido de `supabase/functions/github-webhook/index.ts`.
- Desactiva **Verify JWT** (GitHub no envía token de Supabase; la firma HMAC del
  webhook es la autenticación).
- Deploy.

### 4.3 Secretos

**Edge Functions → Secrets** (o **Project Settings → Edge Functions**). Añade:

| Secreto | Valor |
|---|---|
| `GITHUB_APP_ID` | ID numérico de la GitHub App |
| `GITHUB_APP_PRIVATE_KEY` | Clave privada `.pem` completa, con `\n` escapados |
| `GITHUB_APP_SLUG` | Slug de la App (lo que va tras `github.com/apps/`) |
| `GITHUB_WEBHOOK_SECRET` | Cadena aleatoria larga (la misma que en GitHub) |
| `FRONTEND_URL` | URL de GitHub Pages, sin barra final |
| `ALLOWED_ORIGIN` | Origen permitido para CORS (tu URL de Pages o `*`) |
| `OPENHANDS_URL` | Opcional: URL de un Agent Server propio (informativo) |

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` los inyecta Supabase; no los añadas.

---

## 5. Crear la GitHub App (conexión multicuenta)

GitHub → **Settings → Developer settings → GitHub Apps → New GitHub App**.

- **Homepage URL**: tu URL de GitHub Pages.
- **Callback URL**: `https://<proyecto>.supabase.co/functions/v1/api/github/callback`
- **Setup URL**: la misma, marcando *Redirect on update*.
- **Webhook URL**: `https://<proyecto>.supabase.co/functions/v1/github-webhook`
- **Webhook secret**: el mismo `GITHUB_WEBHOOK_SECRET`.

Permisos de repositorio:

| Permiso | Nivel |
|---|---|
| Contents | Read & write |
| Pull requests | Read & write |
| Actions | Read & write |
| Metadata | Read |
| Pages | Read |

Eventos: **Installation**, **Installation repositories**, **Pull request**.

Después de crearla:

1. Genera una **private key** y cópiala como `GITHUB_APP_PRIVATE_KEY`.
2. Copia el **App ID** y el **slug**.

Cada cuenta personal u organización que instale la App genera una conexión
independiente. El administrador puede conectar tantas como necesite; los
repositorios de cada instalación se listan por separado.

---

## 6. Publicar el frontend en GitHub Pages

1. Sube el repositorio a GitHub (rama `main`).
2. **Settings → Pages**:
   - Source: **Deploy from a branch**.
   - Branch: `main`, carpeta **`/docs`**.
3. Espera al despliegue y abre `https://usuario.github.io/MenutechIA/`.

Puedes conectar un dominio propio más adelante desde la misma pantalla.

---

## 7. Preparar cada repositorio de trabajo

En cada repositorio que vaya a usar un developer:

1. Copia `supabase/templates/openhands-task.yml` en
   `.github/workflows/openhands-task.yml`.
2. **Settings → Secrets and variables → Actions → New repository secret**:
   `LLM_API_KEY` con tu clave de OpenAI (o del proveedor compatible).
   También puedes definirlo una vez a nivel de organización.

Sin este workflow, las tareas fallarán con el aviso correspondiente en el chat.

---

## 8. Primera prueba

1. Abre la web, inicia sesión como administrador.
2. **Integraciones GitHub → Conectar cuenta**, instala la App en una cuenta y
   autoriza los repositorios.
3. Vuelve a la plataforma: la cuenta aparece con su número de repositorios.
4. **Developers → Nuevo developer**: correo, contraseña y repositorio asignado.
5. **Repositorios**: revisa la URL de GitHub Pages si el proyecto la tiene.
6. Cierra sesión y entra con el developer: se abre su chat con el repositorio ya
   cargado. Envía una instrucción y sigue el progreso.
7. Cuando termine, el Pull Request aparece en el chat y en el panel del
   administrador. Fusiónalo desde GitHub.

---

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| "Configura docs/assets/js/env.js" | Faltan URL o anon key | Rellena `env.js` y recarga |
| El login dice credenciales incorrectas | Usuario no confirmado | Confírmalo en Authentication → Users |
| No aparecen repositorios | Webhook no llegó | Botón **Sincronizar** en Integraciones |
| "La GitHub App no está configurada" | Faltan secretos | Revisa `GITHUB_APP_ID` y la clave privada |
| La tarea falla al instante | Falta el workflow en el repo | Copia `openhands-task.yml` |
| El agente no hace nada | Falta `LLM_API_KEY` en el repo | Añade el secreto en Actions |
| El chat no se actualiza solo | Realtime no configurado | Vuelve a ejecutar `schema.sql` |
