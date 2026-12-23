// MenutechIA · cliente directo de OpenHands Cloud (modo prueba, sin permisos)
//
// Habla con la API V1 de OpenHands (por defecto https://app.all-hands.dev)
// usando la clave de API que el usuario pega en el navegador. No hay Supabase,
// ni login, ni base de datos: todo vive en localStorage.

import { el, escapeHtml, relativeTime, toast } from './util.js';
import { applyBranding } from './runtime.js';

const DEFAULTS = {
  base: 'https://app.all-hands.dev',
  key: '',
  repo: '',
  branch: '',
};

const STORE = {
  base: 'menutech.oh.base',
  key: 'menutech.oh.key',
  repo: 'menutech.oh.repo',
  branch: 'menutech.oh.branch',
};

const state = {
  base: localStorage.getItem(STORE.base) || DEFAULTS.base,
  key: localStorage.getItem(STORE.key) || DEFAULTS.key,
  repo: localStorage.getItem(STORE.repo) || DEFAULTS.repo,
  branch: localStorage.getItem(STORE.branch) || DEFAULTS.branch,
  me: null,
  view: null,
  starting: false,
  sending: false,
  polling: null,
  events: new Map(),
  conversation: null,
  history: [],
};

const nodes = {
  messages: document.getElementById('messages'),
  scroll: document.getElementById('chat-scroll'),
  list: document.getElementById('conversation-list'),
  status: document.getElementById('run-status'),
  repo: document.getElementById('repo-badge'),
  branch: document.getElementById('branch-badge'),
  openLink: document.getElementById('open-in-openhands'),
  prompt: document.getElementById('prompt'),
  send: document.getElementById('send'),
  form: document.getElementById('composer-form'),
  sending: document.getElementById('sending'),
  sendingText: document.getElementById('sending-text'),
  composerStatus: document.getElementById('composer-status'),
  account: document.getElementById('account-name'),
  accountMeta: document.getElementById('account-meta'),
  accountAvatar: document.getElementById('account-avatar'),
  modal: document.getElementById('connect-modal'),
  modalError: document.getElementById('connect-error'),
  inputKey: document.getElementById('oh-key'),
  inputBase: document.getElementById('oh-base'),
  inputRepo: document.getElementById('oh-repo'),
  inputBranch: document.getElementById('oh-branch'),
  connectForm: document.getElementById('connect-form'),
};

const RUNNING = new Set(['running', 'waiting_for_confirmation', 'paused']);
const START_LABELS = {
  WORKING: 'Preparando el sandbox…',
  WAITING_FOR_SANDBOX: 'Esperando un sandbox libre…',
  PREPARING_REPOSITORY: 'Clonando el repositorio…',
  RUNNING_SETUP_SCRIPT: 'Ejecutando el script de configuración…',
  SETTING_UP_GIT_HOOKS: 'Configurando hooks de git…',
  SETTING_UP_SKILLS: 'Cargando skills…',
  STARTING_CONVERSATION: 'Arrancando la conversación…',
  READY: 'Conversación lista',
  ERROR: 'Error al crear la conversación',
};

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
      response.status === 401
        ? 'Clave de API no válida o caducada.'
        : `${response.status}: ${message}`,
    );
    error.status = response.status;
    throw error;
  }
  return data;
}

const usersMe = () => oh('/api/v1/users/me');
const searchConversations = () => oh('/api/v1/app-conversations/search?limit=20');
const startConversation = (body) =>
  oh('/api/v1/app-conversations', { method: 'POST', body });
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
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
    return `<pre class="code"><code>${code}</code></pre>`;
  });
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\n/g, '<br />');
  return text;
}

function statusLabel(status) {
  const map = {
    idle: 'En espera',
    running: 'Ejecutando',
    paused: 'En pausa',
    waiting_for_confirmation: 'Esperando confirmación',
    finished: 'Terminada',
    error: 'Error',
    stuck: 'Atascada',
    deleting: 'Eliminando',
  };
  return map[status] ?? status ?? 'Sin estado';
}

function scrollToBottom() {
  nodes.scroll.scrollTop = nodes.scroll.scrollHeight;
}

function setStatus(status, detail) {
  if (!nodes.status) return;
  nodes.status.textContent = status ? statusLabel(status) : 'Sin conversación';
  nodes.status.dataset.status = status ?? '';
  nodes.composerStatus.textContent = detail ?? (status ? statusLabel(status) : '');
}

function updateComposer() {
  const busy = state.starting || state.sending || RUNNING.has(state.conversation?.execution_status);
  nodes.send.disabled = busy || !state.key;
  nodes.prompt.disabled = state.starting;
  nodes.sending.classList.toggle('visible', busy);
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
    node.addEventListener('click', () => openConversation(item.id).catch((err) => toast(err.message, { type: 'error' })));
    nodes.list.append(node);
  }
}

function renderHeader() {
  const conversation = state.conversation;
  nodes.repo.textContent = conversation?.selected_repository || state.repo || 'Sin repositorio';
  if (conversation?.selected_branch || state.branch) {
    nodes.branch.textContent = conversation?.selected_branch || state.branch;
    nodes.branch.classList.remove('hidden');
  } else {
    nodes.branch.classList.add('hidden');
  }
  setStatus(conversation?.execution_status ?? null, conversation ? undefined : 'Sin conversación');
  if (conversation?.conversation_ui_url) {
    nodes.openLink.href = conversation.conversation_ui_url;
    nodes.openLink.classList.remove('hidden');
  } else {
    nodes.openLink.classList.add('hidden');
  }
}

function eventNode(event) {
  const kind = event.kind ?? event.type;

  if (kind === 'MessageEvent') {
    const role = event.llm_message?.role ?? event.source;
    const agent = role !== 'user';
    const text = textFromContent(event.llm_message?.content) || textFromContent(event.extended_content);
    if (!text.trim()) return null;
    return el(`
      <div class="msg ${agent ? 'agent' : 'user'}" data-event="${event.id}">
        ${agent ? '<div class="msg-avatar">AI</div>' : ''}
        <div>
          ${agent ? '<div class="who">OpenHands</div>' : ''}
          <div class="bubble">${renderMarkdown(text)}</div>
        </div>
      </div>
    `);
  }

  if (kind === 'ActionEvent') {
    const thought = textFromContent(event.thought) || textFromContent(event.action?.thought);
    const args = event.action ? JSON.stringify(event.action, null, 2) : '';
    return el(`
      <details class="event" open>
        <summary><span class="tag">${escapeHtml(event.tool_name ?? 'acción')}</span><span>Acción del agente</span></summary>
        ${thought ? `<p>${renderMarkdown(thought)}</p>` : ''}
        <pre>${escapeHtml(args.slice(0, 4000))}</pre>
      </details>
    `);
  }

  if (kind === 'ObservationEvent') {
    const observation = event.observation ?? {};
    const output =
      textFromContent(observation.content) ||
      observation.stdout ||
      observation.output ||
      JSON.stringify(observation, null, 2);
    const failed = observation.exit_code !== undefined && observation.exit_code !== 0;
    const hasOutput = String(output).trim().length > 0;
    return el(`
      <details class="event ${failed ? 'is-error' : ''}" ${hasOutput || failed ? 'open' : ''}>
        <summary><span class="tag">${escapeHtml(event.tool_name ?? 'resultado')}</span><span>Resultado${failed ? ' (error)' : ''}</span></summary>
        <pre>${escapeHtml(String(output).slice(0, 6000))}</pre>
      </details>
    `);
  }

  if (kind === 'ErrorEvent' || event.error) {
    return el(`<div class="status-line"><span class="pill error">${escapeHtml(event.detail ?? event.error ?? 'Error')}</span></div>`);
  }

  return null;
}

function renderEvents() {
  nodes.messages.innerHTML = '';
  const events = [...state.events.values()].sort((a, b) =>
    String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')),
  );
  let rendered = 0;
  for (const event of events) {
    const node = eventNode(event);
    if (node) {
      nodes.messages.append(node);
      rendered += 1;
    }
  }
  if (!rendered) {
    nodes.messages.innerHTML = `
      <section class="welcome">
        <div class="brand"><span class="brand-mark">M</span><span>OpenHands</span></div>
        <h2>Prueba OpenHands desde aquí</h2>
        <p>
          Pide un cambio y el agente trabajará en un sandbox real. Si indicas un
          repositorio, lo clonará antes de empezar.
        </p>
        <div class="suggestions">
          <button class="suggestion" data-prompt="Crea un archivo saludo.py que imprima 'hola mundo' y ejecútalo">Probar con código</button>
          <button class="suggestion" data-prompt="Lista los archivos del directorio de trabajo y explica qué hay">Explorar el sandbox</button>
        </div>
      </section>`;
    nodes.messages.querySelectorAll('[data-prompt]').forEach((button) => {
      button.addEventListener('click', () => {
        nodes.prompt.value = button.dataset.prompt;
        nodes.prompt.focus();
      });
    });
  }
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

/* ------------------------------ acciones ----------------------------- */
async function loadHistory() {
  try {
    const data = await searchConversations();
    state.history = data?.items ?? data ?? [];
    renderHistory();
  } catch (err) {
    if (err.status === 401) openConnect('La clave de API no es válida.');
    else toast(err.message, { type: 'error' });
  }
}

async function loadAccount() {
  if (!state.key) return;
  try {
    state.me = await usersMe();
    const name = state.me?.name || state.me?.email || 'Cuenta conectada';
    nodes.account.textContent = name;
    nodes.accountMeta.textContent = state.me?.email ?? 'OpenHands Cloud';
    nodes.accountAvatar.textContent = String(name).slice(0, 1).toUpperCase();
    await loadHistory();
  } catch (err) {
    nodes.account.textContent = 'Sin conexión';
    nodes.accountMeta.textContent = err.message;
    openConnect(err.message);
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
      if (!RUNNING.has(state.conversation?.execution_status) && state.conversation?.execution_status) {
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
    if (task?.status === 'ERROR') throw new Error(task.detail ?? 'OpenHands no pudo crear el sandbox');
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new Error('La creación del sandbox tardó demasiado (8 min).');
}

async function sendPrompt() {
  const text = nodes.prompt.value.trim();
  if (!text || state.sending || state.starting) return;
  if (!state.key) {
    openConnect();
    return;
  }

  state.sending = true;
  updateComposer();
  nodes.sending.classList.add('visible');
  nodes.prompt.value = '';
  nodes.prompt.style.height = 'auto';

  try {
    if (!state.conversation?.id) {
      state.starting = true;
      state.sending = false;
      nodes.sendingText.textContent = 'Creando sandbox y preparando el repositorio…';
      setStatus('running', 'Creando conversación…');
      state.events.clear();
      renderEvents();
      nodes.messages.innerHTML = `
        <div class="msg user"><div><div class="bubble">${renderMarkdown(text)}</div></div></div>
        <div class="status-line"><span class="pill"><span class="spinner"></span>Creando sandbox y preparando el repositorio…</span></div>`;
      scrollToBottom();

      const task = await startConversation({
        initial_message: { role: 'user', content: [{ type: 'text', text }], run: true },
        ...(state.repo ? { selected_repository: state.repo } : {}),
        ...(state.branch ? { selected_branch: state.branch } : {}),
      });
      const taskId = task?.id;
      const conversationId = task?.app_conversation_id ?? (await waitForConversation(taskId));
      state.starting = false;
      await openConversation(conversationId);
      startPolling();
    } else {
      nodes.sendingText.textContent = 'Enviando instrucción…';
      await sendMessage(state.conversation.id, text);
      const events = await searchEvents(state.conversation.id);
      mergeEvents(events?.items);
      renderEvents();
      state.conversation.execution_status = 'running';
      renderHeader();
      startPolling();
    }
  } catch (err) {
    toast(err.message, { type: 'error' });
    setStatus('error', err.message);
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
  const savedRepo = state.repo;
  const savedBranch = state.branch;
  state.repo = savedRepo;
  state.branch = savedBranch;
  renderHeader();
  renderEvents();
  renderHistory();
  updateComposer();
  nodes.prompt.focus();
}

/* ----------------------------- conexión ------------------------------ */
function openConnect(message) {
  nodes.modal.classList.add('visible');
  nodes.modalError.textContent = message ?? '';
  nodes.modalError.style.display = message ? 'block' : 'none';
  nodes.inputKey.value = state.key ?? '';
  nodes.inputBase.value = state.base ?? DEFAULTS.base;
  nodes.inputRepo.value = state.repo ?? '';
  nodes.inputBranch.value = state.branch ?? '';
  nodes.inputKey.focus();
}

function closeConnect() {
  nodes.modal.classList.remove('visible');
}

nodes.connectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const key = nodes.inputKey.value.trim();
  const base = nodes.inputBase.value.trim() || DEFAULTS.base;
  const repo = nodes.inputRepo.value.trim();
  const branch = nodes.inputBranch.value.trim();
  if (!key) {
    nodes.modalError.textContent = 'Pega una clave de API de OpenHands.';
    nodes.modalError.style.display = 'block';
    return;
  }
  state.key = key;
  state.base = base;
  state.repo = repo;
  state.branch = branch;
  localStorage.setItem(STORE.key, key);
  localStorage.setItem(STORE.base, base);
  localStorage.setItem(STORE.repo, repo);
  localStorage.setItem(STORE.branch, branch);
  closeConnect();
  nodes.account.textContent = 'Conectando…';
  await loadAccount();
  renderHeader();
  updateComposer();
  if (!nodes.modal.classList.contains('visible')) {
    toast('Cuenta de OpenHands conectada', { type: 'success' });
  }
});

document.getElementById('connect-open').addEventListener('click', () => openConnect());
document.getElementById('new-conversation').addEventListener('click', newConversation);
document.getElementById('refresh-history').addEventListener('click', () => loadHistory());
nodes.modal.addEventListener('click', (event) => {
  if (event.target === nodes.modal) closeConnect();
});

nodes.form.addEventListener('submit', (event) => {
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
applyBranding();
renderHeader();
renderHistory();
updateComposer();
if (!state.key) {
  openConnect('Conecta tu cuenta de OpenHands para empezar.');
} else {
  loadAccount();
}
