import { api, openConversationStream } from './api.js';
import { logout } from './auth.js';
import { applyBranding, storeBranding } from './runtime.js';
import {
  el,
  escapeHtml,
  formatDate,
  relativeTime,
  statusLabel,
  toast,
} from './util.js';

const state = {
  profile: null,
  repository: null,
  conversations: [],
  current: null,
  events: [],
  lastEventId: 0,
  ws: null,
  wsRetry: 0,
  running: false,
  status: 'idle',
  sending: false,
  streamingNode: null,
  pendingUserText: null,
  autoScroll: true,
};

const nodes = {
  messages: document.getElementById('messages'),
  scroll: document.getElementById('chat-scroll'),
  list: document.getElementById('conversation-list'),
  repoBadge: document.getElementById('repo-badge'),
  repoPath: document.getElementById('repo-path'),
  branchBadge: document.getElementById('branch-badge'),
  pagesLink: document.getElementById('pages-link'),
  cancel: document.getElementById('cancel-btn'),
  prompt: document.getElementById('prompt'),
  send: document.getElementById('send'),
  form: document.getElementById('composer-form'),
  sending: document.getElementById('sending'),
  sendingText: document.getElementById('sending-text'),
  composerStatus: document.getElementById('composer-status'),
  adminLink: document.getElementById('admin-link'),
  panel: document.getElementById('panel-root'),
};

const ACTIVE_STATUSES = new Set(['preparing', 'running', 'queued']);
const RUNNING_HINTS = {
  preparing: 'Preparando entorno y repositorio…',
  queued: 'En cola…',
  running: 'OpenHands está trabajando…',
  canceled: 'Cancelando…',
};

/* ----------------------------- markdown ----------------------------- */
function renderMarkdown(raw) {
  const blocks = [];
  let text = String(raw ?? '').replaceAll('\r\n', '\n');
  text = text.replaceAll(/```([\w-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    blocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000BLOCK${blocks.length - 1}\u0000`;
  });
  text = escapeHtml(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return text.replaceAll(/\u0000BLOCK(\d+)\u0000/g, (_m, index) => blocks[Number(index)]);
}

/* ----------------------------- rendering ---------------------------- */
function scrollToBottom(force = false) {
  if (!force && !state.autoScroll) return;
  nodes.scroll.scrollTop = nodes.scroll.scrollHeight;
}

function renderProfile() {
  const name = state.profile.displayName || state.profile.email;
  document.getElementById('user-name').textContent = name;
  document.getElementById('user-role').textContent =
    state.profile.role === 'admin' ? 'Administrador' : 'Developer';
  document.getElementById('user-avatar').textContent = name.slice(0, 1).toUpperCase();
  if (state.profile.role === 'admin') nodes.adminLink.classList.remove('hidden');
}

function renderRepository() {
  if (!state.repository) {
    nodes.repoBadge.textContent = 'Sin repositorio asignado';
    return;
  }
  nodes.repoBadge.textContent = state.repository.fullName;
  nodes.repoPath.textContent = `· ${state.repository.defaultBranch}`;
  if (state.repository.pagesUrl) {
    nodes.pagesLink.href = state.repository.pagesUrl;
    nodes.pagesLink.classList.remove('hidden');
  }
  if (state.current?.branchName) {
    nodes.branchBadge.textContent = state.current.branchName;
    nodes.branchBadge.classList.remove('hidden');
  }
}

function dotClass(status) {
  if (ACTIVE_STATUSES.has(status)) return 'dot dot-running';
  if (status === 'completed') return 'dot dot-completed';
  if (status === 'failed') return 'dot dot-failed';
  return 'dot';
}

function renderConversations() {
  nodes.list.innerHTML = '';
  if (!state.conversations.length) {
    nodes.list.append(el('<div class="small muted" style="padding:8px 4px">Aún no hay conversaciones.</div>'));
    return;
  }
  for (const conversation of state.conversations) {
    const item = el(`
      <button class="conv-item ${conversation.id === state.current?.id ? 'active' : ''}" data-id="${conversation.id}">
        <span class="title">${escapeHtml(conversation.title)}</span>
        <span class="meta"><span class="${dotClass(conversation.status)}"></span>${escapeHtml(statusLabel(conversation.status))} · ${escapeHtml(relativeTime(conversation.updatedAt ?? conversation.lastActivityAt))}</span>
      </button>
    `);
    item.addEventListener('click', () => selectConversation(conversation.id));
    nodes.list.append(item);
  }
}

function clearMessages() {
  nodes.messages.innerHTML = '';
  state.events = [];
  state.lastEventId = 0;
  state.streamingNode = null;
}

function renderWelcome() {
  const name = (state.profile.displayName || state.profile.email).split(' ')[0];
  nodes.messages.innerHTML = `
    <section class="welcome">
      <div class="brand"><span class="brand-mark">M</span><span>OpenHands</span></div>
      <h2>Hola, ${escapeHtml(name)}</h2>
      <p>
        Trabajas sobre <strong>${escapeHtml(state.repository?.fullName ?? 'sin repositorio')}</strong>.
        Describe el cambio que necesitas y OpenHands analizará el proyecto, modificará los archivos y
        preparará un Pull Request para que el administrador lo revise.
      </p>
      <div class="suggestions">
        <button class="suggestion" data-prompt="Revisa el proyecto y propone una mejora de rendimiento">Proponer una mejora</button>
        <button class="suggestion" data-prompt="Añade tests para la funcionalidad principal">Añadir tests</button>
        <button class="suggestion" data-prompt="Actualiza el README con instrucciones de instalación">Actualizar el README</button>
      </div>
    </section>
  `;
  nodes.messages.querySelectorAll('[data-prompt]').forEach((button) => {
    button.addEventListener('click', () => {
      nodes.prompt.value = button.dataset.prompt;
      nodes.prompt.focus();
    });
  });
}

function eventNode(event) {
  if (event.kind === 'MessageEvent') {
    const agent = event.role !== 'user';
    const wrapper = el(`
      <div class="msg ${agent ? 'agent' : 'user'}">
        ${agent ? '<div class="msg-avatar">AI</div>' : ''}
        <div>
          ${agent ? '<div class="who">OpenHands</div>' : ''}
          <div class="bubble">${renderMarkdown(event.content)}</div>
        </div>
      </div>
    `);
    wrapper.dataset.eventId = String(event.id ?? '');
    return wrapper;
  }

  if (event.kind === 'ActionEvent' || event.kind === 'ObservationEvent') {
    const isError = event.status === 'error';
    const open = isError || event.kind === 'ActionEvent';
    const details = el(`
      <details class="event ${isError ? 'is-error' : ''}" ${open ? 'open' : ''}>
        <summary>
          <span class="tag">${escapeHtml(event.toolName ?? event.kind)}</span>
          <span>${escapeHtml(
            event.kind === 'ActionEvent' ? 'Acción del agente' : 'Resultado',
          )}</span>
        </summary>
        <pre>${escapeHtml(event.content ?? '')}</pre>
      </details>
    `);
    return details;
  }

  if (event.kind === 'PullRequestEvent') {
    const payload = event.payload ?? {};
    const files = payload.files ?? [];
    return el(`
      <div class="pr-card">
        <div class="pr-head">
          <span class="badge badge-ok">Pull Request #${escapeHtml(payload.number ?? '')}</span>
          <span>${escapeHtml(payload.title ?? 'Cambios propuestos')}</span>
        </div>
        ${
          files.length
            ? `<div class="files">${files
                .map(
                  (file) =>
                    `<span><span>${escapeHtml(file.path)}</span><span class="muted">${file.additions ?? 0}+ / ${file.deletions ?? 0}-</span></span>`,
                )
                .join('')}</div>`
            : ''
        }
        <div class="row">
          <a class="btn btn-sm" href="${escapeHtml(payload.url ?? '#')}" target="_blank" rel="noopener">Abrir en GitHub</a>
          ${payload.branch ? `<span class="small muted">rama ${escapeHtml(payload.branch)} → ${escapeHtml(payload.base ?? 'main')}</span>` : ''}
        </div>
      </div>
    `);
  }

  if (event.kind === 'StatusEvent') {
    const isError = event.status === 'error';
    const isWarning = event.status === 'warning';
    const isOk = event.status === 'completed';
    const showSpinner = ['preparing', 'running', 'analyzing', 'pull_request'].includes(
      event.status,
    );
    return el(`
      <div class="status-line">
        <span class="pill ${isError ? 'error' : isOk ? 'ok' : ''}">
          ${showSpinner ? '<span class="spinner"></span>' : ''}
          ${isWarning ? '⚠ ' : ''}${escapeHtml(event.content ?? '')}
        </span>
      </div>
    `);
  }

  return null;
}

function appendEvent(event, { persist = true } = {}) {
  if (!event) return;
  if (persist) {
    if (event.id && event.id <= state.lastEventId) return;
    if (event.id) state.lastEventId = event.id;
    state.events.push(event);
  }
  const node = eventNode(event);
  if (!node) return;
  if (event.kind === 'MessageEvent' && event.role === 'user') {
    const local = nodes.messages.querySelector('[data-local-user="1"]');
    if (local) local.remove();
  }
  nodes.messages.append(node);
  scrollToBottom();
}

function renderEvents() {
  const collapsedStatuses = new Set();
  for (const event of state.events) {
    if (event.kind === 'ConversationStateUpdateEvent') continue;
    if (event.kind === 'StatusEvent') {
      // Keep only the latest state pill of each kind to avoid noise.
      const key = event.status;
      if (['preparing', 'running', 'analyzing'].includes(key)) {
        if (collapsedStatuses.has(key)) continue;
        collapsedStatuses.add(key);
      }
    }
    const node = eventNode(event);
    if (node) nodes.messages.append(node);
  }
  scrollToBottom(true);
}

/* ----------------------------- data flow ---------------------------- */
async function loadConversations() {
  const data = await api('/api/conversations');
  state.conversations = data.conversations ?? [];
  renderConversations();
}

async function selectConversation(id) {
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) return;
  state.current = conversation;
  state.status = conversation.status;
  state.running = ACTIVE_STATUSES.has(conversation.status);
  clearMessages();
  renderConversations();
  renderRepository();
  updateComposerState();

  if (state.current.branchName) {
    nodes.branchBadge.textContent = state.current.branchName;
    nodes.branchBadge.classList.remove('hidden');
  } else {
    nodes.branchBadge.classList.add('hidden');
  }

  const data = await api(`/api/conversations/${id}/events`);
  state.events = (data.events ?? []).filter((event) => event.kind !== 'ConversationStateUpdateEvent');
  state.lastEventId = state.events.reduce((max, event) => Math.max(max, event.id ?? 0), 0);
  state.running = data.running || ACTIVE_STATUSES.has(conversation.status);

  if (!state.events.length && !state.running) {
    nodes.messages.innerHTML = '';
    const intro = el(`
      <div class="status-line"><span class="pill">Conversación lista · ${escapeHtml(conversation.repositoryFullName ?? state.repository?.fullName ?? '')}</span></div>
    `);
    nodes.messages.append(intro);
  } else {
    nodes.messages.innerHTML = '';
    renderEvents();
  }
  updateComposerState();
  connectSocket();
}

async function newConversation({ silent = false } = {}) {
  const data = await api('/api/conversations', { method: 'POST', body: {} });
  state.conversations.unshift(data.conversation);
  state.current = data.conversation;
  clearMessages();
  renderConversations();
  renderRepository();
  nodes.branchBadge.classList.add('hidden');
  connectSocket();
  if (!silent) {
    nodes.messages.innerHTML = '';
    renderWelcome();
    nodes.prompt.focus();
  }
  return data.conversation;
}

function optimisticUserMessage(text) {
  const node = el(`
    <div class="msg user" data-local-user="1">
      <div><div class="bubble">${renderMarkdown(text)}</div></div>
    </div>
  `);
  nodes.messages.append(node);
  scrollToBottom(true);
  state.pendingUserText = text;
}

async function sendPrompt() {
  const text = nodes.prompt.value.trim();
  if (!text || state.sending) return;
  if (!state.repository) {
    toast('No tienes un repositorio asignado. Habla con el administrador.', { type: 'error' });
    return;
  }
  state.sending = true;
  updateComposerState();
  try {
    if (!state.current) await newConversation({ silent: true });
    nodes.prompt.value = '';
    resizePrompt();
    optimisticUserMessage(text);
    await api(`/api/conversations/${state.current.id}/messages`, {
      method: 'POST',
      body: { message: text },
    });
    state.running = true;
    state.status = 'preparing';
    if (state.current.title === 'Nueva conversación') {
      state.current.title = text.slice(0, 90);
    }
    renderConversations();
    updateComposerState();
    setTimeout(() => loadConversations().catch(() => {}), 1200);
  } catch (err) {
    toast(err.message, { type: 'error' });
    state.running = false;
    updateComposerState();
  } finally {
    state.sending = false;
    updateComposerState();
  }
}

/* ----------------------------- websocket ---------------------------- */
function subscribeSocket() {
  if (!state.current || state.ws?.readyState !== 1) return;
  state.ws.send(
    JSON.stringify({ type: 'subscribe', conversationId: state.current.id }),
  );
}

function scheduleReconnect() {
  if (!state.profile) return;
  const delay = Math.min(2000 * 2 ** state.wsRetry, 15000);
  state.wsRetry += 1;
  setTimeout(connectSocket, delay);
}

function connectSocket() {
  if (!state.current) return;
  state.ws?.close();
  const stream = openConversationStream(state.current.id, {
    onClose: () => {
      state.ws = null;
      scheduleReconnect();
    },
  });
  state.ws = stream;

  stream.addEventListener('open', () => {
    state.wsRetry = 0;
    subscribeSocket();
  });

  stream.addEventListener('message', (message) => {
    let payload;
    try {
      payload = JSON.parse(message.data);
    } catch {
      return;
    }
    handleSocketMessage(payload);
  });

  stream.addEventListener('close', () => {
    if (state.ws === stream) state.ws = null;
  });
}

function handleSocketMessage(payload) {
  if (payload.type === 'event') {
    const event = payload.event;
    if (event.conversationId && state.current && event.conversationId !== state.current.id) return;
    if (event.kind === 'ConversationStateUpdateEvent') return;
    appendEvent(event);
    return;
  }

  if (payload.type === 'delta') {
    const content = payload.delta?.content ?? '';
    if (!content) return;
    if (!state.streamingNode || !state.streamingNode.isConnected) {
      state.streamingNode = el(`
        <div class="msg agent">
          <div class="msg-avatar">AI</div>
          <div><div class="who">OpenHands</div><div class="bubble"></div></div>
        </div>
      `);
      nodes.messages.append(state.streamingNode);
    }
    const bubble = state.streamingNode.querySelector('.bubble');
    bubble.textContent += content;
    scrollToBottom();
    return;
  }

  if (payload.type === 'conversation') {
    const conversation = payload.conversation;
    if (!conversation?.id) return;
    const index = state.conversations.findIndex((item) => item.id === conversation.id);
    if (index >= 0) state.conversations[index] = { ...state.conversations[index], ...conversation };
    if (state.current?.id === conversation.id) {
      state.current = { ...state.current, ...conversation };
      state.status = conversation.status;
      state.running = ACTIVE_STATUSES.has(conversation.status);
      if (conversation.branchName) {
        nodes.branchBadge.textContent = conversation.branchName;
        nodes.branchBadge.classList.remove('hidden');
      }
      updateComposerState();
      if (!state.running) {
        state.streamingNode = null;
        loadConversations().catch(() => {});
      }
    }
    renderConversations();
    return;
  }

  if (payload.type === 'subscribed') {
    state.running = ACTIVE_STATUSES.has(payload.status);
    if (payload.status) state.status = payload.status;
    updateComposerState();
    return;
  }

  if (payload.type === 'error') {
    toast(payload.message ?? 'Error de conexión', { type: 'error' });
  }
}

/* ----------------------------- composer ----------------------------- */
function resizePrompt() {
  nodes.prompt.style.height = 'auto';
  nodes.prompt.style.height = `${Math.min(nodes.prompt.scrollHeight, 220)}px`;
}

function updateComposerState() {
  const busy = state.running || state.sending;
  nodes.send.disabled = busy || !state.repository;
  nodes.prompt.disabled = !state.repository;
  nodes.cancel.classList.toggle('hidden', !state.running);
  nodes.sending.classList.toggle('visible', busy);
  nodes.sendingText.textContent = RUNNING_HINTS[state.status] ?? 'OpenHands está trabajando…';
  nodes.composerStatus.textContent = state.current
    ? statusLabel(state.status)
    : state.repository
      ? 'Nueva conversación'
      : 'Sin repositorio';
  if (state.running) {
    nodes.prompt.placeholder = 'OpenHands está ejecutando la tarea…';
  } else {
    nodes.prompt.placeholder = 'Describe el cambio que necesitas en tu repositorio…';
  }
}

/* ----------------------------- PR panel ----------------------------- */
async function openPullRequests() {
  const modal = el(`
    <div class="modal-backdrop">
      <div class="modal">
        <div class="spread">
          <h3>Pull Requests</h3>
          <button class="btn btn-ghost btn-sm" data-close>Cerrar</button>
        </div>
        <p class="modal-sub">Solo el administrador puede fusionar los cambios.</p>
        <div id="pr-list" class="stack"><div class="small muted">Cargando…</div></div>
      </div>
    </div>
  `);
  nodes.panel.append(modal);
  modal.addEventListener('click', (event) => {
    if (event.target === modal || event.target.hasAttribute('data-close')) modal.remove();
  });
  const list = modal.querySelector('#pr-list');
  try {
    const data = await api('/api/pull-requests?refresh=1');
    const pullRequests = data.pullRequests ?? [];
    if (!pullRequests.length) {
      list.innerHTML = '<div class="small muted">Todavía no hay Pull Requests en tus conversaciones.</div>';
      return;
    }
    list.innerHTML = pullRequests
      .map(
        (pr) => `
        <div class="pr-card">
          <div class="pr-head">
            <span class="badge ${pr.status === 'merged' ? 'badge-ok' : pr.status === 'closed' ? 'badge-danger' : 'badge-accent'}">#${pr.number} ${escapeHtml(statusLabel(pr.status))}</span>
            <span>${escapeHtml(pr.title)}</span>
          </div>
          <div class="small text-dim">${escapeHtml(pr.repositoryFullName)} · ${escapeHtml(formatDate(pr.createdAt))} · ${pr.filesChanged?.length ?? 0} archivo(s)</div>
          <div class="row">
            <a class="btn btn-sm" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener">Abrir en GitHub</a>
            ${pr.pagesUrl ? `<a class="btn btn-sm btn-ghost" href="${escapeHtml(pr.pagesUrl)}" target="_blank" rel="noopener">Ver Pages</a>` : ''}
          </div>
        </div>`,
      )
      .join('');
  } catch (err) {
    list.innerHTML = `<div class="small" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* ----------------------------- boot -------------------------------- */
async function boot() {
  applyBranding();
  try {
    const me = await api('/api/auth/me');
    state.profile = me.user;
    state.repository = me.repository;
    state.conversations = me.conversations ?? [];
    if (me.settings) {
      storeBranding({
        platformName: me.settings.platformName,
        accent: me.settings.accent,
        logoUrl: me.settings.logoUrl,
      });
    }
    if (state.profile.role === 'admin') {
      window.location.href = 'admin.html';
      return;
    }
    renderProfile();
    renderRepository();
    renderConversations();

    if (!state.repository) {
      nodes.messages.innerHTML = `
        <div class="empty-state">
          <h3>Sin repositorio asignado</h3>
          <p>El administrador todavía no te asignó un repositorio.<br />Cuando lo haga, podrás crear conversaciones aquí.</p>
        </div>`;
      nodes.prompt.disabled = true;
      nodes.send.disabled = true;
      nodes.composerStatus.textContent = 'Sin repositorio';
      return;
    }

    if (state.conversations.length) {
      await selectConversation(state.conversations[0].id);
    } else {
      renderWelcome();
    }
    updateComposerState();
    connectSocket();
  } catch (err) {
    if (err.message === 'not_authenticated' || err.status === 401) {
      window.location.href = 'index.html';
      return;
    }
    nodes.messages.innerHTML = `
      <div class="empty-state">
        <h3>No se pudo cargar la plataforma</h3>
        <p>${escapeHtml(err.message)}</p>
        <button class="btn" onclick="location.reload()">Reintentar</button>
      </div>`;
  }
}

nodes.form.addEventListener('submit', (event) => {
  event.preventDefault();
  sendPrompt();
});

nodes.prompt.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendPrompt();
  }
});
nodes.prompt.addEventListener('input', resizePrompt);

document.getElementById('new-conversation').addEventListener('click', () => {
  newConversation().catch((err) => toast(err.message, { type: 'error' }));
});
document.getElementById('logout').addEventListener('click', logout);
document.getElementById('pr-toggle').addEventListener('click', openPullRequests);

nodes.cancel.addEventListener('click', async () => {
  if (!state.current) return;
  try {
    await api(`/api/conversations/${state.current.id}/cancel`, { method: 'POST' });
    toast('Cancelación solicitada');
  } catch (err) {
    toast(err.message, { type: 'error' });
  }
});

nodes.scroll.addEventListener('scroll', () => {
  const distance = nodes.scroll.scrollHeight - nodes.scroll.scrollTop - nodes.scroll.clientHeight;
  state.autoScroll = distance < 120;
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.current) {
    selectConversation(state.current.id).catch(() => {});
  }
});

boot();
