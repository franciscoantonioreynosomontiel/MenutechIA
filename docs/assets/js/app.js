// Cliente del servicio de agentes: conversaciones, eventos y envío de
// instrucciones. La clave del usuario vive solo en este navegador.

import { el, escapeHtml, relativeTime, toast } from './util.js';

const config = window.MENUTECH_CONFIG ?? {};
const DEFAULT_BASE = config.openhandsUrl || 'https://app.all-hands.dev';

function applyAccent() {
  document.documentElement.style.setProperty('--accent', config.accent || '#f97316');
}
const GITHUB_SETTINGS_URL = 'https://app.all-hands.dev/settings';

const STORE = {
  base: 'menutech.oh.base',
  key: 'menutech.oh.key',
  repo: 'menutech.oh.repo',
  autopush: 'menutech.oh.autopush',
};

const state = {
  base: localStorage.getItem(STORE.base) || DEFAULT_BASE,
  key: localStorage.getItem(STORE.key) || '',
  repo: localStorage.getItem(STORE.repo) || '',
  autopush: localStorage.getItem(STORE.autopush) === '1',
  me: null,
  git: null,
  repos: [],
  conversation: null,
  events: new Map(),
  history: [],
  starting: false,
  sending: false,
  polling: null,
};

const nodes = {
  messages: document.getElementById('messages'),
  scroll: document.getElementById('chat-scroll'),
  list: document.getElementById('conversation-list'),
  status: document.getElementById('run-status'),
  autoBadge: document.getElementById('auto-badge'),
  title: document.getElementById('conv-title'),
  prompt: document.getElementById('prompt'),
  send: document.getElementById('send'),
  composerForm: document.getElementById('composer-form'),
  sending: document.getElementById('sending'),
  composerStatus: document.getElementById('composer-status'),
  modal: document.getElementById('connect-modal'),
  error: document.getElementById('connect-error'),
  inputKey: document.getElementById('oh-key'),
  inputBase: document.getElementById('oh-base'),
  connectForm: document.getElementById('connect-form'),
  submit: document.getElementById('connect-submit'),
  changeKey: document.getElementById('change-key'),
  step: document.getElementById('repo-step'),
  ghRow: document.getElementById('gh-row'),
  ghLogin: document.getElementById('gh-login'),
  ghNote: document.getElementById('gh-note'),
  ghConnect: document.getElementById('gh-connect'),
  repoField: document.getElementById('repo-field'),
  repoSearch: document.getElementById('repo-search'),
  repoOptions: document.getElementById('repo-options'),
  autoMain: document.getElementById('auto-main'),
  quickActions: document.getElementById('quick-actions'),
  actionPR: document.getElementById('action-pr'),
  actionMain: document.getElementById('action-main'),
  done: document.getElementById('connect-done'),
};

const RUNNING = new Set(['running', 'waiting_for_confirmation', 'paused']);
const START_LABELS = {
  WORKING: 'Preparando…',
  WAITING_FOR_SANDBOX: 'Buscando espacio…',
  PREPARING_REPOSITORY: 'Preparando…',
  RUNNING_SETUP_SCRIPT: 'Preparando…',
  SETTING_UP_GIT_HOOKS: 'Preparando…',
  SETTING_UP_SKILLS: 'Preparando…',
  STARTING_CONVERSATION: 'Iniciando…',
  READY: 'Listo',
  ERROR: 'No se pudo empezar',
};

const PR_REQUEST = 'Publica los cambios y abre un Pull Request, por favor.';
const MAIN_REQUEST = 'Sube los cambios directamente a la rama principal, sin Pull Request, por favor.';

/* ------------------------------- API --------------------------------- */
async function oh(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${state.base.replace(/\/$/, '')}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${state.key}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!response.ok) {
    const detail = data?.detail ?? data?.message ?? data?.error ?? response.statusText;
    const message = typeof detail === 'string' ? detail : JSON.stringify(detail);
    const error = new Error(
      response.status === 401 ? 'La clave de API no es válida o ha caducado.' : message,
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

const usersMe = () => oh('/api/v1/users/me');
const gitInfo = () => oh('/api/v1/users/git-info');
const gitRepositories = () =>
  oh('/api/v1/git/repositories/search?provider=github&limit=100');
const searchConversations = () => oh('/api/v1/app-conversations/search?limit=20');
const startConversation = (body) => oh('/api/v1/app-conversations', { method: 'POST', body });
const startTask = (id) => oh(`/api/v1/app-conversations/start-tasks?ids=${id}`);
const getConversation = (id) => oh(`/api/v1/app-conversations?ids=${id}`);
const searchEvents = (id) => oh(`/api/v1/conversation/${id}/events/search?limit=100`);
const sendMessage = (id, text) =>
  oh(`/api/v1/app-conversations/${id}/send-message`, {
    method: 'POST',
    body: { role: 'user', content: [{ type: 'text', text }], run: true },
  });

/* ----------------------------- helpers ------------------------------- */
function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (typeof block === 'string' ? block : block?.text ?? ''))
    .filter(Boolean)
    .join('\n');
}

function renderMarkdown(raw) {
  let text = escapeHtml(String(raw ?? ''));
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, _lang, code) => `<pre class="code"><code>${code}</code></pre>`);
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return text.replace(/\n/g, '<br />');
}

const INTERNAL_MARKERS = [
  /<REPO_CONTEXT>/i,
  /<UNTRUSTED_CONTENT>/i,
  /BEGIN context from/i,
  /You are OpenHands/i,
  /<SYSTEM_MESSAGE>/i,
];
const INTERNAL_PREFIXES = ['please continue', 'continue please'];

function isInternalMessage(text) {
  const value = String(text ?? '').trim();
  if (!value) return true;
  if (INTERNAL_MARKERS.some((pattern) => pattern.test(value))) return true;
  const lower = value.toLowerCase();
  return INTERNAL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function cleanAgentText(raw) {
  let text = String(raw ?? '').replace(/```[^\n]*\n?[\s\S]*?```/g, '').replace(/```/g, '');
  text = text.replace(/\/workspace\/project\/[^\s`"'()[\]{},;:]+/g, (path) => {
    if (path.endsWith('/')) return '';
    const parts = path.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  });
  text = text.replace(/\/workspace\/[^\s`"'()[\]{},;:]+/g, '');
  text = text.replace(/openhands-workspace-[A-Za-z0-9_-]+/g, 'rama de trabajo');
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function statusLabel(status) {
  const map = {
    idle: 'En espera',
    running: 'Trabajando',
    paused: 'En pausa',
    waiting_for_confirmation: 'Esperando confirmación',
    finished: 'Listo',
    error: 'Error',
    stuck: 'Sin respuesta',
    deleting: 'Cerrando',
  };
  return map[status] ?? status ?? 'Sin estado';
}

function scrollToBottom() {
  nodes.scroll.scrollTop = nodes.scroll.scrollHeight;
}

function setStatus(status, detail) {
  nodes.status.textContent = status ? statusLabel(status) : '';
  nodes.status.classList.toggle('hidden', !status);
  nodes.status.classList.toggle('is-error', status === 'error' || status === 'stuck');
  nodes.status.classList.toggle('is-ok', status === 'finished');
  nodes.composerStatus.textContent = detail ?? (status ? statusLabel(status) : '');
}

function isBusy() {
  return Boolean(state.starting || state.sending || RUNNING.has(state.conversation?.execution_status));
}

function updateComposer() {
  const busy = isBusy();
  nodes.send.disabled = busy || !state.key;
  nodes.prompt.disabled = state.starting;
  nodes.sending.classList.toggle('visible', busy);
  updateTyping();
  updateQuickActions();
}

function updateTyping() {
  const existing = nodes.messages.querySelector('.typing-row');
  if (!isBusy() || !nodes.messages.querySelector('.msg.user')) {
    existing?.remove();
    return;
  }
  if (existing) return;
  nodes.messages.append(el(`
    <div class="typing-row" aria-live="polite" aria-label="El asistente está trabajando">
      <div class="typing-bubble"><span></span><span></span><span></span></div>
    </div>
  `));
  scrollToBottom();
}

function updateQuickActions() {
  const show = Boolean(state.conversation?.id) && !isBusy();
  nodes.quickActions.classList.toggle('hidden', !show);
  nodes.actionPR.classList.toggle('hidden', state.autopush);
}

/* ---------------------------- rendering ------------------------------ */
function renderHistory() {
  nodes.list.innerHTML = '';
  if (!state.history.length) {
    nodes.list.append(el('<div class="small muted" style="padding:8px 4px">Sin conversaciones todavía.</div>'));
    return;
  }
  for (const item of state.history) {
    const active = item.id === state.conversation?.id ? 'active' : '';
    const dot =
      item.execution_status === 'running'
        ? 'dot dot-running'
        : item.execution_status === 'finished'
          ? 'dot dot-completed'
          : item.execution_status === 'error'
            ? 'dot dot-failed'
            : 'dot';
    const node = el(`
      <button class="conv-item ${active}" data-id="${item.id}">
        <span class="title">${escapeHtml(item.title || 'Conversación sin título')}</span>
        <span class="meta"><span class="${dot}"></span>${escapeHtml(
          statusLabel(item.execution_status),
        )} · ${escapeHtml(relativeTime(item.updated_at ?? item.created_at))}</span>
      </button>
    `);
    node.addEventListener('click', () =>
      openConversation(item.id).catch((err) => toast(err.message, { type: 'error' })),
    );
    nodes.list.append(node);
  }
}

function renderHeader() {
  const conversation = state.conversation;
  nodes.title.textContent = conversation?.title || '';
  document.title = conversation?.title || 'Chat';
  nodes.autoBadge.classList.toggle('hidden', !state.autopush);
  setStatus(conversation?.execution_status ?? null, conversation ? undefined : '');
  updateQuickActions();
}

function messageNode(event) {
  const role = event.llm_message?.role ?? event.source;
  const isUser = role === 'user';
  const isAgent = role === 'agent' || role === 'assistant';
  if (!isUser && !isAgent) return null;

  let text =
    textFromContent(event.llm_message?.content) || textFromContent(event.extended_content);
  if (isAgent) text = cleanAgentText(text);
  if (isInternalMessage(text) || !text.trim()) return null;

  return el(`
    <div class="msg ${isAgent ? 'agent' : 'user'}" data-event="${escapeHtml(event.id ?? '')}">
      ${isAgent ? '<div class="who">Asistente</div>' : ''}
      <div class="bubble">${renderMarkdown(text)}</div>
    </div>
  `);
}

function renderEvents() {
  nodes.messages.innerHTML = '';
  const events = [...state.events.values()].sort((a, b) =>
    String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')),
  );

  let rendered = 0;
  for (const event of events) {
    const kind = event.kind ?? event.type;
    if (kind === 'MessageEvent') {
      const node = messageNode(event);
      if (node) {
        nodes.messages.append(node);
        rendered += 1;
      }
      continue;
    }
    if (kind === 'ErrorEvent') {
      console.warn('OpenHands ErrorEvent', event);
      nodes.messages.append(
        el(
          '<div class="status-line"><span class="pill is-error">No se pudo completar la tarea. Puedes volver a pedirlo.</span></div>',
        ),
      );
      rendered += 1;
    }
  }

  if (!rendered && state.conversation?.id && isBusy()) {
    nodes.messages.innerHTML =
      '<div class="status-line"><span class="pill"><span class="spinner"></span>El asistente está trabajando…</span></div>';
  } else if (!rendered) {
    nodes.messages.innerHTML = `
      <section class="welcome">
        <h2>¿En qué quieres que trabaje?</h2>
        <p>
          Cuéntame qué necesitas con tus palabras. Yo hago el trabajo y te respondo
          con el resultado, sin terminal ni detalles técnicos.
        </p>
        <div class="suggestions">
          <button class="suggestion" data-prompt="Añade una sección de bienvenida al README">Mejorar el README</button>
          <button class="suggestion" data-prompt="Revisa el proyecto y propón tres mejoras">Proponer mejoras</button>
          <button class="suggestion" data-prompt="Ejecuta los tests y corrige los que fallan">Arreglar tests</button>
        </div>
      </section>`;
    nodes.messages.querySelectorAll('[data-prompt]').forEach((button) => {
      button.addEventListener('click', () => {
        nodes.prompt.value = button.dataset.prompt;
        nodes.prompt.focus();
      });
    });
  }
  updateTyping();
  scrollToBottom();
}

function mergeEvents(items) {
  let added = false;
  for (const item of items ?? []) {
    const id = item.id ?? `${item.timestamp}:${item.kind}`;
    if (state.events.has(id)) continue;
    state.events.set(id, item);
    added = true;
  }
  return added;
}

/* --------------------------- repositorios ---------------------------- */
function renderRepoOptions(filter = '') {
  const term = filter.trim().toLowerCase();
  const items = state.repos.filter((repo) => repo.full_name.toLowerCase().includes(term));
  nodes.repoOptions.innerHTML = '';

  const none = el(`
    <button class="repo-option ${state.repo ? '' : 'active'}" type="button" data-repo="">
      <span>Sin repositorio (espacio vacío)</span>
    </button>
  `);
  nodes.repoOptions.append(none);

  for (const repo of items) {
    const active = repo.full_name === state.repo ? 'active' : '';
    const node = el(`
      <button class="repo-option ${active}" type="button" data-repo="${escapeHtml(repo.full_name)}">
        <span>${escapeHtml(repo.full_name)}</span>
        <span class="side">${repo.is_public ? 'público' : 'privado'}</span>
      </button>
    `);
    nodes.repoOptions.append(node);
  }

  nodes.repoOptions.querySelectorAll('[data-repo]').forEach((button) => {
    button.addEventListener('click', () => {
      state.repo = button.dataset.repo;
      localStorage.setItem(STORE.repo, state.repo);
      renderRepoOptions(nodes.repoSearch.value);
      renderHeader();
      renderEvents();
    });
  });
}

function renderGitRow() {
  if (state.git?.login) {
    nodes.ghLogin.textContent = '@' + state.git.login;
    const count = state.repos.length;
    nodes.ghNote.textContent = count
      ? `${count} ${count === 1 ? 'repositorio disponible' : 'repositorios disponibles'}`
      : 'No hay repositorios disponibles';
    nodes.ghConnect.classList.add('hidden');
  } else {
    nodes.ghLogin.textContent = 'Sin repositorios';
    nodes.ghNote.textContent = 'Revisa la conexión de la cuenta';
    nodes.ghConnect.textContent = 'Abrir ajustes';
    nodes.ghConnect.classList.remove('hidden');
  }
  nodes.ghConnect.href = GITHUB_SETTINGS_URL;
}

async function loadRepositories() {
  try {
    const data = await gitRepositories();
    state.repos = (data?.items ?? []).slice().sort((a, b) => a.full_name.localeCompare(b.full_name));
  } catch {
    state.repos = [];
  }
  renderRepoOptions(nodes.repoSearch.value);
  renderGitRow();
}

async function loadGit() {
  try {
    state.git = await gitInfo();
  } catch {
    state.git = null;
  }
  if (state.git) {
    await loadRepositories();
  } else {
    state.repos = [];
    renderRepoOptions();
  }
  renderGitRow();
}

/* ------------------------------ acciones ----------------------------- */
async function loadAccount() {
  if (!state.key) return;
  try {
    state.me = await usersMe();
    await loadGit();
    renderHeader();
    await loadHistory();
  } catch (err) {
    openConnect(err.message, 1);
  }
}

async function loadHistory() {
  try {
    const data = await searchConversations();
    state.history = data?.items ?? [];
    renderHistory();
  } catch (err) {
    if (err.status === 401) openConnect(err.message, 1);
    else toast(err.message, { type: 'error' });
  }
}

function stopPolling() {
  if (state.polling) {
    clearInterval(state.polling);
    state.polling = null;
  }
}

function startPolling() {
  stopPolling();
  state.polling = setInterval(async () => {
    if (!state.conversation?.id) return;
    try {
      const items = await getConversation(state.conversation.id);
      const fresh = items?.[0];
      if (fresh) {
        state.conversation = { ...state.conversation, ...fresh };
        renderHeader();
        updateComposer();
      }
      const events = await searchEvents(state.conversation.id);
      if (mergeEvents(events?.items)) renderEvents();
      if (state.conversation?.execution_status && !RUNNING.has(state.conversation.execution_status)) {
        stopPolling();
        loadHistory().catch(() => {});
      }
    } catch (err) {
      stopPolling();
      toast(err.message, { type: 'error' });
    }
  }, 3000);
}

async function openConversation(id) {
  stopPolling();
  const items = await getConversation(id);
  const conversation = items?.[0];
  if (!conversation) throw new Error('Conversación no encontrada');
  state.conversation = conversation;
  state.events.clear();
  renderHeader();
  const events = await searchEvents(id);
  mergeEvents(events?.items);
  renderEvents();
  updateComposer();
  if (RUNNING.has(conversation.execution_status)) startPolling();
  renderHistory();
}

async function waitForConversation(taskId) {
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    const tasks = await startTask(taskId);
    const task = Array.isArray(tasks) ? tasks.find((item) => item.id === taskId) ?? tasks[0] : tasks;
    setStatus(task?.status === 'READY' ? 'idle' : 'running', START_LABELS[task?.status] ?? task?.status);
    if (task?.status === 'READY' && task.app_conversation_id) return task.app_conversation_id;
    if (task?.status === 'ERROR') throw new Error(task.detail ?? 'No se pudo empezar la conversación.');
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new Error('La preparación tardó demasiado. Inténtalo de nuevo.');
}

function buildSystemSuffix() {
  const base =
    'Responde siempre en español, con un tono natural y cercano. Al terminar una tarea, cuenta en pocas líneas qué hiciste y el resultado. No muestres salidas de terminal, bloques de código, rutas del repositorio ni detalles internos del entorno.';
  if (state.autopush) {
    return `${base} Al terminar, haz commit de los cambios y súbelos directamente a la rama principal con git push origin HEAD:main (usa master si es la rama principal). No crees ramas nuevas ni Pull Requests.`;
  }
  return `${base} Deja los cambios guardados en el espacio de trabajo y espera la siguiente instrucción. Si el usuario pide un Pull Request, publícalo entonces.`;
}

async function sendText(text) {
  const previous = state.conversation.execution_status;
  state.sending = true;
  state.conversation.execution_status = 'running';
  renderHeader();
  updateComposer();

  try {
    await sendMessage(state.conversation.id, text);
  } catch (err) {
    state.conversation.execution_status = previous ?? 'idle';
    toast(err.message, { type: 'error' });
    setStatus('error', err.message);
    state.sending = false;
    updateComposer();
    return;
  }

  startPolling();
  try {
    const events = await searchEvents(state.conversation.id);
    mergeEvents(events?.items);
    renderEvents();
  } catch {
    // El sondeo sigue intentando traer los eventos.
  } finally {
    state.sending = false;
    updateComposer();
  }
}

async function runQuickAction(kind) {
  if (!state.conversation?.id || isBusy()) return;
  await sendText(kind === 'pr' ? PR_REQUEST : MAIN_REQUEST);
}

async function sendPrompt() {
  const text = nodes.prompt.value.trim();
  if (!text || isBusy()) return;
  if (!state.key) {
    openConnect('Necesitas tu clave de acceso para empezar.', 1);
    return;
  }

  nodes.prompt.value = '';
  nodes.prompt.style.height = 'auto';

  if (state.conversation?.id) {
    await sendText(text);
    return;
  }

  state.starting = true;
  state.sending = false;
  state.events.clear();
  setStatus('running', 'Preparando…');
  nodes.messages.innerHTML = `<div class="msg user"><div class="bubble">${renderMarkdown(text)}</div></div>`;
  updateTyping();
  updateComposer();

  try {
    const task = await startConversation({
      initial_message: { role: 'user', content: [{ type: 'text', text }], run: true },
      ...(state.repo ? { selected_repository: state.repo } : {}),
      system_message_suffix: buildSystemSuffix(),
    });
    const conversationId = task?.app_conversation_id ?? (await waitForConversation(task?.id));
    state.starting = false;
    await openConversation(conversationId);
    startPolling();
  } catch (err) {
    toast(err.message, { type: 'error' });
    setStatus('error', err.message);
    nodes.messages.innerHTML = '';
    renderEvents();
  } finally {
    state.starting = false;
    state.sending = false;
    updateComposer();
  }
}

function newConversation() {
  stopPolling();
  state.conversation = null;
  state.events.clear();
  renderHeader();
  renderEvents();
  renderHistory();
  updateComposer();
  nodes.prompt.focus();
}

/* ----------------------------- conexión ------------------------------ */
function openConnect(message, step = 1) {
  nodes.modal.classList.add('visible');
  nodes.error.textContent = message ?? '';
  nodes.error.classList.toggle('visible', Boolean(message));
  nodes.inputKey.value = state.key ?? '';
  nodes.inputBase.value = state.base ?? DEFAULT_BASE;
  nodes.autoMain.checked = state.autopush;
  nodes.repoSearch.value = '';
  goToStep(step);
}

function closeConnect() {
  nodes.modal.classList.remove('visible');
}

function goToStep(step) {
  const second = step === 2;
  nodes.step.classList.toggle('hidden', !second);
  nodes.submit.classList.toggle('hidden', second);
  nodes.changeKey.classList.toggle('hidden', !second);
  nodes.inputKey.disabled = second;
  if (second) {
    renderGitRow();
    renderRepoOptions(nodes.repoSearch.value);
  } else {
    nodes.inputKey.focus();
  }
}

async function connect() {
  const key = nodes.inputKey.value.trim();
  const base = nodes.inputBase.value.trim() || DEFAULT_BASE;
  if (!key) {
    openConnect('Pega tu clave de acceso.', 1);
    return;
  }
  state.key = key;
  state.base = base;
  localStorage.setItem(STORE.key, key);
  localStorage.setItem(STORE.base, base);
  nodes.error.classList.remove('visible');
  nodes.submit.disabled = true;
  nodes.submit.textContent = 'Conectando…';

  try {
    state.me = await usersMe();
    nodes.ghLogin.textContent = 'Cargando…';
    nodes.ghNote.textContent = 'Leyendo la integración de GitHub';
    goToStep(2);
    await loadGit();
    renderHeader();
    loadHistory().catch(() => {});
  } catch (err) {
    state.key = '';
    localStorage.removeItem(STORE.key);
    openConnect(err.message, 1);
  } finally {
    nodes.submit.disabled = false;
    nodes.submit.textContent = 'Continuar';
  }
}

nodes.connectForm.addEventListener('submit', (event) => {
  event.preventDefault();
  connect();
});

nodes.done.addEventListener('click', () => {
  closeConnect();
  renderHeader();
  renderEvents();
  updateComposer();
  toast('Configuración guardada', { type: 'success' });
});

nodes.changeKey.addEventListener('click', () => goToStep(1));
nodes.repoSearch.addEventListener('input', () => renderRepoOptions(nodes.repoSearch.value));
nodes.autoMain.addEventListener('change', () => {
  state.autopush = nodes.autoMain.checked;
  localStorage.setItem(STORE.autopush, state.autopush ? '1' : '0');
  renderHeader();
  updateComposer();
});
nodes.actionPR.addEventListener('click', () => runQuickAction('pr'));
nodes.actionMain.addEventListener('click', () => runQuickAction('main'));
nodes.modal.querySelectorAll('[data-close]').forEach((button) =>
  button.addEventListener('click', closeConnect),
);
nodes.modal.addEventListener('click', (event) => {
  if (event.target === nodes.modal) closeConnect();
});

document.getElementById('connect-open').addEventListener('click', () => openConnect(null, state.key ? 2 : 1));
document.getElementById('new-conversation').addEventListener('click', newConversation);
document.getElementById('refresh-history').addEventListener('click', () => loadHistory());

nodes.composerForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendPrompt();
});

nodes.prompt.addEventListener('input', () => {
  nodes.prompt.style.height = 'auto';
  nodes.prompt.style.height = `${Math.min(nodes.prompt.scrollHeight, 220)}px`;
});
nodes.prompt.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendPrompt();
  }
});

/* ------------------------------- boot -------------------------------- */
applyAccent();
nodes.autoMain.checked = state.autopush;
renderHeader();
renderHistory();
updateComposer();
if (!state.key) {
  openConnect('Pega tu clave de acceso para empezar.', 1);
} else {
  loadAccount();
}
