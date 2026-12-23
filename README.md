# MenutechIA

Chat propio para usar **OpenHands** sobre tus repositorios de GitHub.

Abre la página, pega tu clave de API de OpenHands, elige cuenta de GitHub y
repositorio, y pide cambios desde el chat. OpenHands prepara el entorno, trabaja
sobre el repositorio y te deja la rama y el Pull Request.

No hay servidor propio, ni base de datos, ni login: es una página estática que
habla directamente con la API de OpenHands desde el navegador.

## Uso

1. Entra en `https://TU-USUARIO.github.io/MenutechIA/`.
2. Pega tu **clave de API** de OpenHands (`app.all-hands.dev` → Settings → API Keys).
3. Elige la **cuenta de GitHub** y el **repositorio** donde quieres trabajar.
4. Escribe lo que necesitas y sigue el trabajo en el chat.

La clave se guarda solo en tu navegador (`localStorage`). No se sube al repositorio.

## Qué hace el chat

- Crea la conversación en OpenHands y te muestra el progreso de forma simple.
- Conversa contigo: tú pides, el asistente trabaja y responde qué hizo.
- No muestra terminal, pasos de herramientas, rutas internas ni bloques de código.
- Mantiene varias conversaciones con historial en la barra lateral.
- Permite seguir pidiendo cosas en la misma conversación.
- Al terminar, puedes pedir el Pull Request o publicar directo en la rama principal.

## Publicar los cambios

En **Configuración** hay un interruptor: **Publicar directo en la rama principal**.

- **Apagado** (por defecto): el asistente deja los cambios guardados. Cuando
  quieras, pulsa **Crear Pull Request** en el chat.
- **Encendido**: al terminar, el asistente hace commit y sube los cambios a
  `main` (o `master`) sin crear Pull Request.

El interruptor se aplica a las conversaciones nuevas. También puedes usar el
botón **Publicar en main** al final de cualquier conversación.

## Requisitos

- Cuenta de OpenHands con crédito o plan activo.
- Tu cuenta de GitHub conectada en OpenHands (Settings → Integrations).
  Los repositorios se leen de esa conexión, así que no hay que dar permisos otra vez.

## Estructura

```
docs/                    ← esto publica GitHub Pages
  index.html             chat
  assets/styles.css
  assets/js/app.js       cliente de la API de OpenHands
  assets/js/util.js
  assets/js/config.js    color y servidor (opcional)
```

## Publicarlo en GitHub Pages

1. Repo → **Settings → Pages**.
2. Source: **Deploy from a branch**.
3. Branch `main`, carpeta **`/docs`**. Guardar.

La página queda en `https://TU-USUARIO.github.io/MenutechIA/`. Puedes conectar un
dominio propio desde esa misma pantalla.

## Cómo habla con OpenHands

| Uso | Endpoint |
|---|---|
| Cuenta | `GET /api/v1/users/me` |
| Cuenta de GitHub | `GET /api/v1/users/git-info` |
| Repositorios | `GET /api/v1/git/repositories/search?provider=github` |
| Historial | `GET /api/v1/app-conversations/search` |
| Crear conversación | `POST /api/v1/app-conversations` (incluye `system_message_suffix`) |
| Progreso del entorno | `GET /api/v1/app-conversations/start-tasks?ids=` |
| Estado | `GET /api/v1/app-conversations?ids=` |
| Eventos | `GET /api/v1/conversation/{id}/events/search` |
| Nueva instrucción | `POST /api/v1/app-conversations/{id}/send-message` |

El servidor permite CORS desde cualquier origen, por eso la página puede llamarlo
directamente sin proxy.

## Personalizar

`docs/assets/js/config.js`:

```js
window.MENUTECH_CONFIG = {
  accent: '#f97316',
  openhandsUrl: 'https://app.all-hands.dev',
};
```

## Límites conocidos

- La clave vive en el navegador: cualquiera con acceso a ese equipo puede verla.
  Cuando quieras usuarios y permisos de verdad se resuelve con un intermediario.
- Necesitas GitHub conectado en OpenHands; si no, verás solo el sandbox vacío.
- Si el plan no tiene crédito, la conversación falla al arrancar y el chat lo dice.
