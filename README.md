# MenutechIA

Chat propio para usar **OpenHands Cloud** sobre los repositorios de GitHub de cada
persona del equipo. El frontend es HTML, CSS y JavaScript; Supabase aporta login,
roles, aislamiento de datos y almacenamiento cifrado de las claves.

## Roles

- **Superadmin**: ve y usa las 3 cuentas de OpenHands. Gestiona usuarios, roles y
  claves desde **Configuración**.
- **Admin**: ve la actividad de los devs en **solo lectura**. No ve la cuenta del
  superadmin ni puede obtener las claves de OpenHands.
- **Dev**: solo ve su cuenta, sus repositorios y sus conversaciones.

Cada cuenta de OpenHands tiene su propia conexión de GitHub. Los repositorios que
ve cada dev salen de la cuenta de OpenHands asignada a ese dev, no de una lista
compartida.

## Cómo funciona

```
Navegador (HTML/CSS/JS)
   │ login Supabase → sesión
   ├─ lee perfiles/cuentas con RLS
   ├─ pide su clave a una función SQL (Vault)
   └─ llama a OpenHands directamente con esa clave
        │
Supabase
   ├─ Auth: usuarios
   ├─ Postgres + RLS: mt_profiles, mt_openhands_accounts, mt_conversations, mt_messages
   └─ Vault: claves de OpenHands cifradas
```

- Las claves **no se guardan en el navegador** ni en una tabla legible por el
  cliente. Viven en **Supabase Vault**.
- Un dev puede obtener únicamente la clave de su cuenta. Un admin no puede obtener
  ninguna. El superadmin puede obtener las tres.
- Para que un admin vea el trabajo de un dev sin recibir su clave, el navegador
  del dev sincroniza un **espejo** limpio de sus conversaciones en `mt_conversations`
  y `mt_messages`. El admin lee ese espejo en solo lectura.
- Las tablas nuevas usan el prefijo `mt_`. La migración **no modifica ni borra**
  tablas existentes.

## Puesta en marcha

### 1. Crear las tablas y funciones

Abre el **SQL Editor** de tu proyecto Supabase y ejecuta:

```text
supabase/migrations/001_menutech_multiuser.sql
```

No cambia tus tablas actuales: solo crea objetos `mt_*`.

### 2. Crear los usuarios

En **Authentication → Users**, crea las cuentas del superadmin, los admins y los
devs. Si no quieres esperar la confirmación por correo, marca la opción de
auto-confirmar al crearlas.

La interfaz no tiene registro público: los usuarios los crea el superadmin. Por
seguridad, desactiva **Allow new users to sign up** en
**Authentication → Providers → Email**.

### 3. Asignar roles y cuentas

Edita `supabase/seed.example.sql`, cambia los correos de ejemplo por los tuyos y
ejecútalo en el SQL Editor. Crea:

- un perfil para cada usuario;
- el rol `superadmin`, `admin` o `dev`;
- las 3 filas de `mt_openhands_accounts` (`Principal`, `Dev 1`, `Dev 2`).

Los nombres de los secretos quedan como `OH_KEY_OWNER`, `OH_KEY_DEV1` y
`OH_KEY_DEV2`.

### 4. Guardar las claves de OpenHands

Entra como **superadmin** y abre **Configuración → Claves de OpenHands**. Pega la
clave de cada cuenta y pulsa **Guardar**. Se guardan cifradas en Vault.

También puedes hacerlo por SQL:

```sql
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_OWNER', 'OpenHands principal');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV1', 'OpenHands dev 1');
select vault.create_secret('PEGA_LA_KEY', 'OH_KEY_DEV2', 'OpenHands dev 2');
```

### 5. Conectar GitHub en cada cuenta de OpenHands

En `app.all-hands.dev`, entra a cada cuenta de OpenHands y conecta su cuenta de
GitHub en **Settings → Integrations**. Así cada API key ve solo los repositorios
de su dueño.

### 6. Publicar

GitHub Pages sirve la carpeta `/docs` de la rama `main`. La configuración de
Supabase está en `docs/assets/js/config.js`.

## Uso

1. Entra con tu correo y contraseña.
2. Elige la cuenta de OpenHands si eres superadmin o admin.
3. Elige el repositorio y escribe lo que necesitas.
4. Al terminar, pide **Crear Pull Request** o usa **Publicar en main**.
5. En **Configuración** puedes activar **Publicar directo en la rama principal**.

Si el superadmin activa esa opción, la conversación nueva pide a OpenHands hacer
commit y `git push` a `main`/`master` sin Pull Request. Si está apagada, el
asistente deja los cambios y espera la siguiente instrucción.

## Permisos y seguridad

- La seguridad real está en **RLS** y en las funciones `security definer`, no en
  ocultar botones.
- El rol se guarda en `mt_profiles`; no se usa `user_metadata` para autorizar.
- Un dev no puede leer cuentas, conversaciones ni claves de otro dev.
- Un admin solo puede leer cuentas cuyo dueño tenga rol `dev`; nunca la cuenta del
  superadmin.
- Un admin no puede llamar a `mt_account_key` para una cuenta de dev. Por eso su
  vista es de solo lectura de verdad: no tiene la clave para actuar.
- El superadmin puede usar las tres cuentas y rotar sus claves.
- `base_url` está restringido a `https://app.all-hands.dev` para que una clave no
  pueda enviarse a otro servidor.
- La `anon key` de Supabase es pública; la `service_role` no se usa en el frontend.
  Revisa que tus tablas existentes tengan **RLS activado**: la migración no las
  toca, pero la anon key permite intentar leerlas si están abiertas.

## Estructura

```text
docs/
  index.html                 login, chat y configuración
  assets/styles.css          tema claro con naranja
  assets/js/app.js           sesión, roles, cuentas, chat y espejo
  assets/js/util.js          escapeHtml, el, toast, relativeTime
  assets/js/config.js        URL y anon key de Supabase
  assets/js/vendor/supabase.js
supabase/
  migrations/001_menutech_multiuser.sql
  seed.example.sql
  README.md                  pasos detallados de activación
```

## API de OpenHands usada

Cada llamada se hace desde el navegador con la clave de la cuenta seleccionada:

| Uso | Endpoint |
|---|---|
| Cuenta | `GET /api/v1/users/me` |
| GitHub | `GET /api/v1/users/git-info` |
| Repositorios | `GET /api/v1/git/repositories/search?provider=github&limit=100` |
| Historial | `GET /api/v1/app-conversations/search?limit=20` |
| Crear conversación | `POST /api/v1/app-conversations` |
| Progreso del entorno | `GET /api/v1/app-conversations/start-tasks?ids=…` |
| Estado | `GET /api/v1/app-conversations?ids=…` |
| Eventos | `GET /api/v1/conversation/{id}/events/search?limit=100` |
| Nueva instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

`POST /api/v1/app-conversations` incluye `initial_message`,
`selected_repository` y `system_message_suffix`.

## Límites conocidos

- El navegador de un dev necesita su propia clave en memoria para llamar a
  OpenHands. Un XSS podría robarla; por eso se escapa todo el contenido y se usa
  una librería de Supabase vendorizada. Para aislamiento total haría falta un
  proxy server-side (Edge Function).
- El espejo que ve el admin se actualiza cuando el dev usa esta interfaz. Si el
  dev trabaja directamente en `app.all-hands.dev`, esa actividad no aparece.
- No pegues claves ni datos sensibles en el chat: el espejo guarda los mensajes
  para que los admins puedan revisar la actividad.
- Los usuarios se crean en Supabase Authentication; la interfaz no tiene registro.
- Si la rama principal está protegida, GitHub puede rechazar el push. El agente
  lo dirá en el chat.
- Cada cuenta de OpenHands consume sus propios créditos y límites.
- El plan gratuito de Supabase tiene límites de peticiones; para 3 devs trabajando
  muchas horas puede convenir un plan pago.
