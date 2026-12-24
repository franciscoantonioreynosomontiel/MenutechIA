import {
  AUTH,
  MAIN_REQUEST,
  OhClient,
  PR_REQUEST,
  RUNNING,
  START_LABELS,
  SYNC_DELAY,
  accountLabel,
  canUseAccount,
  conversationStatus,
  createKeyLoader,
  dbLoadMirrorHistory,
  dbLoadMirrorMessages,
  dbUpsertConversation,
  dbUpsertConversations,
  dbUpsertMessages,
  el,
  escapeHtml,
  friendlyAgentError,
  friendlyError,
  getAuthContext,
  isAdmin,
  isSuperadmin,
  loadAccounts,
  loadProfiles,
  relativeTime,
  renderMarkdown,
  signOut,
  storageKey,
  timeValue,
  toast,
  visibleMessage,
} from './core.js';

const state = {
  ctx: null,
  accounts: [],
  profiles: [],
  account: null,
  client: null,
  keyReady: false,
  keyStatus: new Map(),
  repo: null,
  reposByAccount: new Map(),
  repoError: '',
  history: [],
  conversation: null,
  events: new Map(),
  starting: false,
  sending: false,
  polling: null,
  notice: '',
  status: null,
  syncTimer: null,
  syncing: false,
  syncedEvents: new Set(),
};

let applyEpoch = 0;

const nodes = {
  accountBox: document.getElementById('account-box'),
  accountSelect: document.getElementById('account-select'),
  repoBox: document.getElementById('repo-box'),
  repoSelect: document.getElementById('repo-select'),
  accountPill: document.getElementById('account-pill'),
  userEmail: document.getElementById('user-email'),
  configLink: document.getElementById('config-link'),
  logout: document.getElementById('logout'),
  newConversation: document.getElementById('new-conversation'),
  refreshHistory: document.getElementById('refresh-history'),
  list: document.getElementById('conversation-list'),
  title: document.getElementById('conv-title'),
  readonlyBadge: document.getElementById('readonly-badge'),
  autoBadge: document.getElementById('auto-badge'),
  status: document.getElementById('run-status'),
  scroll: document.getElementById('chat-scroll'),
  messages: document.getElementById('messages'),
  topbar: document.querySelector('.topbar'),
  composer: document.getElementById('composer'),
  composerForm: document.getElementById('composer-form'),
  readonlyBar: document.getElementById('readonly-bar'),
  prompt: document.getElementById('prompt'),
  send: document.getElementById('send'),
  sending: document.getElementById('sending'),
  quickActions: document.getElementById('quick-actions'),
  actionPR: document.getElementById('action-pr'),
  actionMain: document.getElementById('action-main'),
  composerStatus: document.getElementById('composer-status'),
};

function isReadonly() {
  return !state.account || !canUseAccount(state.account, state.ctx?.profile);
}

function isBusy() {
  return state.starting || state.sending || RUNNING.has(state.conversation?.execution_status);
}

function setStatus(status, detail = '') {
  state.status = status ? { status, detail } : null;
  nodes.status.classList.toggle('hidden', !status);
  nodes.status.textContent = status ? detail || conversationStatus(status) : '';
}

function scrollToBottom() {
  nodes.scroll.scrollTop = nodes.scroll.scrollHeight;
}

function resizePrompt() {
  nodes.prompt.style.height = 'auto';
  nodes.prompt.style.height = `${Math.min(nodes.prompt.scrollHeight, 220)}px`;
}

function renderAccountSelector() {
  const show =
    isSuperadmin(state.ctx?.profile) ||
    isAdmin(state.ctx?.profile) ||
    state.accounts.length > 1;
  nodes.accountBox.classList.toggle('hidden', !show);
  nodes.accountSelect.innerHTML = '';
  for (const account of state.accounts) {
    const option = document.createElement('option');
    option.value = account.id;
    option.textContent = accountName(account);
    nodes.accountSelect.append(option);
  }
  nodes.accountSelect.disabled = !state.accounts.length;
  if (state.account) nodes.accountSelect.value = state.account.id;
}

function accountName(account) {
  return account?.label || accountLabel(account);
}

function mainAccount() {
  return (
    state.accounts.find((account) => /principal/i.test(account?.label ?? '') || account?.slug === 'principal') ??
    state.accounts[0] ??
    null
  );
}

function isMainAccount(account) {
  return Boolean(account) && account.id === mainAccount()?.id;
}

function repoName(repo) {
  return repo?.name || String(repo?.full_name ?? '').split('/').pop() || 'Repositorio';
}

function repoOptions(repos, current) {
  const list = repos.slice();
  if (current && !list.some((repo) => repo.full_name === current)) {
    list.unshift({ full_name: current, name: repoName({ full_name: current }) });
  }
  return [
    '<option value="">Elige un repositorio</option>',
    ...list.map((repo) => `<option value="${escapeHtml(repo.full_name)}" ${repo.full_name === current ? 'selected' : ''}>${escapeHtml(repoName(repo))}</option>`),
  ].join('');
}

function renderRepoSelector() {
  const repos = state.account ? state.reposByAccount.get(state.account.id) ?? [] : [];
  const show =
    Boolean(state.account) &&
    canUseAccount(state.account, state.ctx?.profile) &&
    state.keyReady &&
    (repos.length > 0 || Boolean(state.repo));
  nodes.repoBox.classList.toggle('hidden', !show);
  nodes.repoSelect.innerHTML = show ? repoOptions(repos, state.repo) : '';
  nodes.repoSelect.disabled = !show || isBusy();
  if (show) nodes.repoSelect.value = state.repo || '';
}

async function loadKeyStatus(accounts) {
  const entries = await Promise.all(
    accounts.map(async (account) => {
      try {
        const { data, error } = await AUTH.rpc('mt_account_has_key', { p_account_id: account.id });
        return [account.id, error ? false : Boolean(data)];
      } catch {
        return [account.id, false];
      }
    }),
  );
  return new Map(entries);
}

async function loadRepositories(epoch) {
  const account = state.account;
  if (!account || !state.client || !state.keyReady) {
    renderRepoSelector();
    return;
  }
  let repos = state.reposByAccount.get(account.id);
  if (!repos) {
    try {
      const data = await state.client.gitRepositories();
      repos = data?.items ?? [];
      state.reposByAccount.set(account.id, repos);
    } catch (error) {
      if (epoch !== null && epoch !== applyEpoch) return;
      state.repoError = friendlyError(error, 'No se pudieron cargar los repositorios.');
      repos = [];
    }
  }
  if (epoch !== null && epoch !== applyEpoch) return;
  const stored = localStorage.getItem(storageKey('repo', account.id));
  const available = new Set(repos.map((repo) => repo.full_name));
  state.repo =
    (stored && (available.has(stored) || stored === account.default_repository) ? stored : null) ||
    account.default_repository ||
    repos[0]?.full_name ||
    null;
  renderRepoSelector();
  updateComposer();
}

function renderUserChip() {
  nodes.userEmail.textContent = state.ctx?.profile?.email ?? '';
  nodes.configLink.classList.toggle('hidden', !isSuperadmin(state.ctx?.profile));
}

function renderHeader() {
  const conversation = state.conversation;
  nodes.topbar.classList.toggle('hidden', !conversation);
  nodes.title.textContent = conversation?.title || '';
  document.title = conversation?.title || 'Chat · MenutechIA';
  const showAccountBox =
    isSuperadmin(state.ctx?.profile) ||
    isAdmin(state.ctx?.profile) ||
    state.accounts.length > 1;
  nodes.accountPill.classList.toggle('hidden', !state.account || showAccountBox);
  nodes.accountPill.textContent = state.account ? accountName(state.account) : '';
  nodes.readonlyBadge.classList.toggle('hidden', !isReadonly());
  nodes.autoBadge.classList.toggle(
    'hidden',
    !state.account || !canUseAccount(state.account, state.ctx?.profile) || !state.account.auto_main,
  );
  setStatus(conversation?.execution_status ?? null, conversation ? '' : '');
  updateQuickActions();
}

function preferredAccountId() {
  const profile = state.ctx?.profile;
  if (!profile) return null;
  const hasKey = (id) => Boolean(state.keyStatus.get(id));
  const stored = localStorage.getItem(storageKey('account', profile.id));
  if (stored && state.accounts.some((account) => account.id === stored) && hasKey(stored)) return stored;

  if (isSuperadmin(profile)) {
    const main = state.accounts.find(isMainAccount);
    if (main && hasKey(main.id)) return main.id;
    const withKey = state.accounts.find((account) => hasKey(account.id));
    return withKey?.id ?? main?.id ?? state.accounts[0]?.id ?? null;
  }
  if (isAdmin(profile)) return state.accounts[0]?.id ?? null;
  return state.accounts.find((account) => account.owner_id === profile.id)?.id ?? null;
}

function renderHistory() {
  nodes.list.innerHTML = '';
  if (!state.history.length) {
    const text = isReadonly()
      ? 'Sin actividad registrada'
      : state.account
        ? 'Sin conversaciones'
        : 'Sin cuenta';
    nodes.list.append(el(`<div class="hint" style="padding: 8px 6px">${text}</div>`));
    return;
  }

  for (const item of state.history) {
    const active = state.conversation?.id === item.id ? 'active' : '';
    const meta = `${conversationStatus(item.execution_status)} · ${relativeTime(item.updated_at || item.created_at)}`;
    const node = el(`
      <button class="conv-item ${active}" type="button" data-conv="${escapeHtml(item.id)}">
        <span class="title">${escapeHtml(item.title || 'Sin título')}</span>
        <span class="meta">${escapeHtml(meta)}</span>
      </button>
    `);
    node.addEventListener('click', () => openConversation(item.id));
    nodes.list.append(node);
  }
}

function rememberConversation(conversation) {
  if (!conversation?.id) return;
  const index = state.history.findIndex((item) => item.id === conversation.id);
  if (index >= 0) {
    state.history[index] = { ...state.history[index], ...conversation };
  } else {
    state.history = [conversation, ...state.history];
  }
  renderHistory();
}

function renderNotice(title, text, action = null) {
  const actionHtml = action
    ? `<a class="btn btn-sm btn-primary" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`
    : '';
  nodes.messages.append(
    el(`
      <section class="welcome">
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(text)}</p>
        ${actionHtml ? `<div class="row">${actionHtml}</div>` : ''}
      </section>
    `),
  );
}

function renderWelcome() {
  if (state.notice) {
    renderNotice('No se pudo preparar la cuenta', state.notice, configActionForSuperadmin());
    return;
  }
  if (!state.account) {
    renderNotice(
      'Sin cuenta de OpenHands',
      isAdmin(state.ctx?.profile)
        ? 'No hay cuentas para mostrar.'
        : isSuperadmin(state.ctx?.profile)
          ? 'Abre Configuración y asígnala a tu usuario.'
          : 'Pide acceso a la persona que administra la cuenta.',
      isSuperadmin(state.ctx?.profile)
        ? { href: 'configuracion.html', label: 'Abrir Configuración' }
        : null,
    );
    return;
  }
  if (isReadonly()) {
    renderNotice(
      'Solo lectura',
      'Elige una conversación para ver la actividad. No puedes enviar mensajes.',
    );
    return;
  }
  if (!state.keyReady) {
    renderNotice(
      'Cuenta sin clave',
      isSuperadmin(state.ctx?.profile)
        ? 'Esta cuenta no tiene la clave de OpenHands. Añádela en Configuración o elige la cuenta principal en el selector.'
        : 'La cuenta todavía no está lista. Pide acceso a la persona que administra.',
      configActionForSuperadmin(),
    );
    return;
  }
  if (!state.repo && !state.account.default_repository) {
    renderNotice(
      'Sin repositorio',
      state.repoError ||
        (isSuperadmin(state.ctx?.profile)
          ? 'Conecta GitHub en OpenHands o elige un repositorio en la barra.'
          : 'No hay repositorios disponibles. Pide acceso a quien administra la cuenta.'),
      configActionForSuperadmin(),
    );
    return;
  }

  const section = el(`
    <section class="welcome">
      <h2>¿Qué quieres resolver hoy?</h2>
      <p>Cuéntame el problema o la mejora. Yo trabajo en el proyecto y al terminar te resumo lo que hice.</p>
      <div class="suggestions">
        <button class="suggestion" type="button">Revisa el proyecto y dime qué mejorarías</button>
        <button class="suggestion" type="button">Corrige este error que te voy a contar</button>
        <button class="suggestion" type="button">Añade una mejora pequeña y explícame el resultado</button>
      </div>
    </section>
  `);
  section.querySelectorAll('.suggestion').forEach((button) => {
    button.addEventListener('click', () => {
      nodes.prompt.value = button.textContent.trim();
      nodes.prompt.focus();
      resizePrompt();
    });
  });
  nodes.messages.append(section);
}

function configActionForSuperadmin() {
  return isSuperadmin(state.ctx?.profile)
    ? { href: 'configuracion.html', label: 'Abrir Configuración' }
    : null;
}

function messageNode(event) {
  const message = visibleMessage(event);
  if (!message) return null;
  return el(`
    <div class="msg ${message.role === 'assistant' ? 'agent' : 'user'}" data-event="${escapeHtml(event.id ?? '')}">
      ${message.role === 'assistant' ? '<div class="who">Asistente</div>' : ''}
      <div class="bubble">${renderMarkdown(message.text)}</div>
    </div>
  `);
}

function renderEvents() {
  nodes.messages.innerHTML = '';
  if (!state.conversation) {
    renderWelcome();
    updateTyping();
    scrollToBottom();
    return;
  }

  const events = [...state.events.values()].sort((a, b) => timeValue(a) - timeValue(b));
  const hasAssistant = events.some((event) => {
    if ((event.kind ?? event.type) !== 'MessageEvent') return false;
    return visibleMessage(event)?.role === 'assistant';
  });
  const status = state.conversation.execution_status;
  const showErrors = !hasAssistant || status === 'error' || status === 'stuck';
  const shownErrors = new Set();

  for (const event of events) {
    const kind = event.kind ?? event.type;
    if (kind === 'ErrorEvent') {
      if (!showErrors) continue;
      const message = friendlyAgentError(event);
      if (shownErrors.has(message)) continue;
      shownErrors.add(message);
      nodes.messages.append(
        el(`<div class="status-line"><span class="pill is-error">${escapeHtml(message)}</span></div>`),
      );
      continue;
    }
    if (kind !== 'MessageEvent') continue;
    const node = messageNode(event);
    if (node) nodes.messages.append(node);
  }

  if (!nodes.messages.children.length) {
    if (state.notice) renderNotice('No se pudo preparar la cuenta', state.notice, configActionForSuperadmin());
    else if (isReadonly()) {
      renderNotice(
        'Sin mensajes sincronizados',
        'Esta persona aún no abrió esta conversación en la app. Cuando lo haga, verás aquí el resumen limpio.',
      );
    } else renderWelcome();
  }
  updateTyping();
  scrollToBottom();
}

function updateTyping() {
  const existing = nodes.messages.querySelector('.typing-row');
  if (isReadonly() || !isBusy() || !nodes.messages.querySelector('.msg.user')) {
    existing?.remove();
    return;
  }
  if (existing) return;
  nodes.messages.append(
    el(`
      <div class="typing-row" aria-live="polite" aria-label="El asistente está trabajando">
        <div class="typing-bubble"><span></span><span></span><span></span></div>
      </div>
    `),
  );
  scrollToBottom();
}

function updateQuickActions() {
  const show =
    canUseAccount(state.account, state.ctx?.profile) &&
    state.keyReady &&
    Boolean(state.conversation?.id) &&
    !isBusy();
  const autoMain = Boolean(state.account?.auto_main);
  const showPR = !autoMain;
  const showMain = isSuperadmin(state.ctx?.profile);
  nodes.actionPR.classList.toggle('hidden', !showPR);
  nodes.actionMain.classList.toggle('hidden', !showMain);
  nodes.quickActions.classList.toggle('hidden', !show || (!showPR && !showMain));
}

function updateComposer() {
  const readonly = isReadonly();
  const canUse = canUseAccount(state.account, state.ctx?.profile);
  const hasRepo = Boolean(state.repo || state.account?.default_repository);
  const usable = canUse && state.keyReady && hasRepo;
  const busy = isBusy();

  nodes.composer.classList.toggle('hidden', readonly);
  nodes.readonlyBar.classList.toggle('hidden', !readonly);
  nodes.newConversation.classList.toggle('hidden', readonly || !canUse);
  nodes.newConversation.disabled = !canUse || !state.keyReady;

  if (readonly) {
    nodes.send.disabled = true;
    nodes.prompt.disabled = true;
    nodes.sending.classList.remove('visible');
    nodes.quickActions.classList.add('hidden');
    nodes.composerStatus.textContent = '';
    return;
  }

  nodes.send.disabled = busy || !usable;
  nodes.prompt.disabled = state.starting || !usable;
  nodes.sending.classList.toggle('visible', busy);
  nodes.repoSelect.disabled = busy || !state.keyReady;
  nodes.composerStatus.textContent = !state.keyReady
    ? 'Falta la clave de esta cuenta'
    : !hasRepo
      ? 'No hay repositorio disponible'
      : busy
        ? 'Trabajando…'
        : '';
  updateTyping();
  updateQuickActions();
}

async function loadHistory(epoch = null) {
  if (!state.account) return;
  if (isReadonly()) {
    await loadMirrorHistory(epoch);
    return;
  }
  if (!state.client) return;
  try {
    const data = await state.client.searchConversations();
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = data?.items ?? [];
    renderHistory();
    if (epoch === null || epoch === applyEpoch) syncHistorySummaries().catch(() => {});
  } catch (error) {
    if (epoch !== null && epoch !== applyEpoch) return;
    toast(friendlyError(error, 'No se pudo cargar el historial.'), { type: 'error' });
  }
}

async function syncHistorySummaries() {
  if (!canUseAccount(state.account, state.ctx?.profile) || !state.account || !state.history.length) return;
  const rows = state.history.slice(0, 40).map((item) => ({
    account_id: state.account.id,
    oh_conversation_id: item.id,
    title: item.title ? String(item.title).slice(0, 200) : null,
    execution_status: item.execution_status ?? null,
    selected_repository: item.selected_repository ?? state.repo ?? state.account.default_repository ?? null,
    updated_at: item.updated_at || new Date().toISOString(),
  }));
  await dbUpsertConversations(rows);
}

async function loadMirrorHistory(epoch = null) {
  if (!state.account) {
    state.history = [];
    renderHistory();
    return;
  }
  try {
    const history = await dbLoadMirrorHistory(state.account.id);
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = history;
    renderHistory();
  } catch (error) {
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = [];
    renderHistory();
    toast(friendlyError(error, 'No se pudo cargar la actividad.'), { type: 'error' });
  }
}

async function openConversation(id) {
  if (!state.account) return;
  if (isReadonly()) {
    await openMirrorConversation(id);
    return;
  }
  if (!state.client) return;

  stopPolling();
  try {
    const items = await state.client.getConversation(id);
    const conversation = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
    if (!conversation?.id) throw new Error('Conversación no encontrada.');
    state.conversation = conversation;
    state.syncedEvents.clear();
    state.events.clear();
    state.notice = '';
    rememberConversation(conversation);
    if (conversation.selected_repository) {
      state.repo = conversation.selected_repository;
      localStorage.setItem(storageKey('repo', state.account.id), state.repo);
    }
    renderRepoSelector();
    renderHeader();

    const events = await state.client.searchEvents(id);
    mergeEvents(events?.items);
    renderHistory();
    renderEvents();
    updateComposer();

    if (RUNNING.has(conversation.execution_status)) startPolling();
    else queueMirrorSync();
  } catch (error) {
    toast(friendlyError(error, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

async function openMirrorConversation(id) {
  const item = state.history.find((entry) => entry.id === id);
  if (!item?.mirrorId) {
    toast('No se encontró la conversación en el espejo.', { type: 'error' });
    return;
  }

  try {
    const rows = await dbLoadMirrorMessages(item.mirrorId);
    state.conversation = {
      id: item.id,
      title: item.title,
      execution_status: item.execution_status,
      selected_repository: item.selected_repository,
      updated_at: item.updated_at,
    };
    if (item.selected_repository) {
      state.repo = item.selected_repository;
      localStorage.setItem(storageKey('repo', state.account.id), state.repo);
    }
    renderRepoSelector();
    state.events.clear();
    for (const row of rows) {
      state.events.set(row.oh_event_id, {
        id: row.oh_event_id,
        kind: 'MessageEvent',
        source: row.role === 'user' ? 'user' : 'agent',
        llm_message: { role: row.role, content: [{ type: 'text', text: row.body }] },
        timestamp: row.created_at,
      });
    }
    state.notice = '';
    renderHeader();
    renderHistory();
    renderEvents();
    updateComposer();
  } catch (error) {
    toast(friendlyError(error, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

function stopPolling() {
  if (state.polling) {
    clearInterval(state.polling);
    state.polling = null;
  }
}

function mergeEvents(items) {
  let added = 0;
  for (const event of items ?? []) {
    if (!event?.id || state.events.has(event.id)) continue;
    state.events.set(event.id, event);
    added += 1;
  }
  if (added) queueMirrorSync();
  return added;
}

function startPolling() {
  stopPolling();
  state.polling = setInterval(async () => {
    if (!state.conversation?.id || isReadonly() || !state.client) return;
    try {
      const items = await state.client.getConversation(state.conversation.id);
      const fresh = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
      if (fresh) {
        state.conversation = { ...state.conversation, ...fresh };
        renderHeader();
        updateComposer();
      }
      const events = await state.client.searchEvents(state.conversation.id);
      if (mergeEvents(events?.items)) renderEvents();
      if (state.conversation?.execution_status && !RUNNING.has(state.conversation.execution_status)) {
        stopPolling();
        loadHistory().catch(() => {});
        queueMirrorSync();
      }
    } catch (error) {
      stopPolling();
      toast(friendlyError(error, 'No se pudo actualizar la conversación.'), { type: 'error' });
    }
  }, 3000);
}

function buildSystemSuffix() {
  const base =
    'Responde siempre en español, con un tono natural y cercano. Al terminar una tarea, cuenta en pocas líneas qué hiciste y el resultado. No muestres salidas de terminal, bloques de código, rutas ni nombres del repositorio, ni detalles internos del entorno; di "el proyecto".';
  if (state.account?.auto_main) {
    return `${base} Al terminar, haz commit de los cambios y súbelos directamente a la rama principal con git push origin HEAD:main (usa master si es la rama principal). No crees ramas nuevas ni Pull Requests.`;
  }
  return `${base} Deja los cambios guardados en el espacio de trabajo y espera la siguiente instrucción. Si el usuario pide un Pull Request, publícalo entonces.`;
}

async function waitForConversation(taskId) {
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    const tasks = await state.client.startTask(taskId);
    const task = Array.isArray(tasks) ? tasks.find((item) => item.id === taskId) ?? tasks[0] : tasks;
    setStatus(task?.status === 'READY' ? 'idle' : 'running', START_LABELS[task?.status] ?? task?.status);
    if (task?.status === 'READY' && task.app_conversation_id) return task.app_conversation_id;
    if (task?.status === 'ERROR') throw new Error(task.detail ?? 'No se pudo empezar la conversación.');
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  throw new Error('La preparación tardó demasiado. Inténtalo de nuevo.');
}

async function startNewConversation(text) {
  if (!state.client || isReadonly()) return;
  const repository = state.repo || state.account?.default_repository || null;
  if (!repository) {
    state.notice = 'No hay repositorio disponible. Elige uno en la barra.';
    renderEvents();
    updateComposer();
    return;
  }

  state.starting = true;
  state.sending = false;
  state.notice = '';
  state.events.clear();
  state.syncedEvents.clear();

  const localId = `local-${Date.now()}`;
  state.events.set(localId, {
    id: localId,
    kind: 'MessageEvent',
    source: 'user',
    llm_message: { role: 'user', content: [{ type: 'text', text }] },
    timestamp: new Date().toISOString(),
  });
  state.conversation = {
    id: null,
    title: text.slice(0, 80),
    execution_status: 'starting',
    selected_repository: repository,
  };
  setStatus('starting', 'Preparando…');
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();

  try {
    const task = await state.client.startConversation({
      initial_message: { role: 'user', content: [{ type: 'text', text }], run: true },
      selected_repository: repository,
      system_message_suffix: buildSystemSuffix(),
    });
    const conversationId = task?.app_conversation_id ?? (await waitForConversation(task?.id));
    if (!conversationId) throw new Error('No se pudo crear la conversación.');
    state.starting = false;
    await openConversation(conversationId);
    queueMirrorSync();
  } catch (error) {
    state.conversation = null;
    state.events.clear();
    state.starting = false;
    setStatus('error', friendlyError(error, 'No se pudo empezar la conversación.'));
    toast(friendlyError(error, 'No se pudo empezar la conversación.'), { type: 'error' });
    renderHeader();
    renderHistory();
    renderEvents();
  } finally {
    state.starting = false;
    state.sending = false;
    updateComposer();
  }
}

async function sendText(text) {
  if (!state.conversation?.id || !state.client || !canUseAccount(state.account, state.ctx?.profile)) return;
  const previous = state.conversation.execution_status;
  state.sending = true;
  state.conversation.execution_status = 'running';
  renderHeader();
  updateComposer();

  try {
    await state.client.sendMessage(state.conversation.id, text);
  } catch (error) {
    state.conversation.execution_status = previous ?? 'idle';
    toast(friendlyError(error, 'No se pudo enviar el mensaje.'), { type: 'error' });
    setStatus('error', friendlyError(error, 'No se pudo enviar el mensaje.'));
    state.sending = false;
    updateComposer();
    return;
  }

  startPolling();
  try {
    const events = await state.client.searchEvents(state.conversation.id);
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
  if (!state.conversation?.id || isBusy() || !canUseAccount(state.account, state.ctx?.profile)) return;
  if (kind === 'main' && !isSuperadmin(state.ctx?.profile)) return;
  if (kind === 'pr' && state.account?.auto_main) return;
  await sendText(kind === 'pr' ? PR_REQUEST : MAIN_REQUEST);
}

async function sendPrompt() {
  if (isReadonly() || !canUseAccount(state.account, state.ctx?.profile)) return;
  if (!state.keyReady) {
    toast('La cuenta no tiene clave de OpenHands configurada.', { type: 'error' });
    return;
  }
  if (!state.repo && !state.account?.default_repository) {
    toast('No hay repositorio disponible. Elige uno en la barra.', { type: 'error' });
    return;
  }
  const text = nodes.prompt.value.trim();
  if (!text || isBusy()) return;
  nodes.prompt.value = '';
  resizePrompt();

  if (
    state.conversation?.id &&
    state.repo &&
    state.conversation.selected_repository &&
    state.repo !== state.conversation.selected_repository
  ) {
    await startNewConversation(text);
    return;
  }
  if (state.conversation?.id) {
    await sendText(text);
    return;
  }
  await startNewConversation(text);
}

function newConversation() {
  if (!canUseAccount(state.account, state.ctx?.profile) || !state.keyReady) return;
  stopPolling();
  clearTimeout(state.syncTimer);
  state.syncTimer = null;
  state.conversation = null;
  state.events.clear();
  state.syncedEvents.clear();
  state.notice = '';
  state.starting = false;
  state.sending = false;
  setStatus(null);
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();
  nodes.prompt.focus();
}

function queueMirrorSync() {
  if (!canUseAccount(state.account, state.ctx?.profile) || !state.account || !state.conversation?.id) return;
  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(() => {
    syncMirror().catch(() => {});
  }, SYNC_DELAY);
}

async function syncMirror() {
  if (state.syncing || !canUseAccount(state.account, state.ctx?.profile) || !state.account || !state.conversation?.id) return;
  const accountId = state.account.id;
  const conversation = state.conversation;
  const repo = conversation.selected_repository || state.repo || state.account.default_repository || null;
  const synced = state.syncedEvents;
  const events = [...state.events.values()];
  state.syncing = true;

  try {
    const row = await dbUpsertConversation({
      account_id: accountId,
      oh_conversation_id: conversation.id,
      title: conversation.title ? String(conversation.title).slice(0, 200) : null,
      execution_status: conversation.execution_status ?? null,
      selected_repository: repo,
      updated_at: new Date().toISOString(),
    });

    const rows = [];
    for (const event of events) {
      if (!event?.id || event.id.startsWith('local-') || synced.has(event.id)) continue;
      if ((event.kind ?? event.type) !== 'MessageEvent') continue;
      const message = visibleMessage(event);
      if (!message) continue;
      const created = new Date(event.timestamp ?? Date.now());
      rows.push({
        conversation_id: row.id,
        oh_event_id: event.id,
        role: message.role,
        body: message.text.slice(0, 8000),
        created_at: Number.isNaN(created.getTime()) ? new Date().toISOString() : created.toISOString(),
      });
    }

    await dbUpsertMessages(rows);
    rows.forEach((item) => synced.add(item.oh_event_id));
  } catch (error) {
    console.warn('No se pudo sincronizar el espejo:', error?.message ?? error);
  } finally {
    state.syncing = false;
  }
}

async function applyAccount(account) {
  const epoch = ++applyEpoch;
  stopPolling();
  clearTimeout(state.syncTimer);
  state.syncTimer = null;
  state.account = account ?? null;
  state.client = null;
  state.keyReady = false;
  state.repo = null;
  state.repoError = '';
  state.conversation = null;
  state.events.clear();
  state.history = [];
  state.notice = '';
  state.status = null;
  state.syncing = false;
  state.syncedEvents.clear();
  state.starting = false;
  state.sending = false;

  renderHeader();
  renderHistory();
  renderAccountSelector();
  renderRepoSelector();
  renderUserChip();
  renderEvents();
  updateComposer();

  if (!account) {
    renderEvents();
    updateComposer();
    return;
  }

  if (canUseAccount(account, state.ctx?.profile)) {
    state.client = new OhClient(account, createKeyLoader(account));
    try {
      await state.client.usersMe();
      if (epoch !== applyEpoch) return;
      state.keyReady = true;
      await loadRepositories(epoch);
      if (epoch !== applyEpoch) return;
      await loadHistory(epoch);
      if (epoch !== applyEpoch) return;
    } catch (error) {
      if (epoch !== applyEpoch) return;
      state.keyReady = false;
      state.notice = friendlyError(error, 'No se pudo preparar la cuenta.');
    }
  } else {
    await loadMirrorHistory(epoch);
    if (epoch !== applyEpoch) return;
  }

  renderHeader();
  renderEvents();
  updateComposer();
}

function bind() {
  nodes.accountSelect.addEventListener('change', async () => {
    const account = state.accounts.find((item) => item.id === nodes.accountSelect.value) ?? null;
    if (state.ctx?.profile?.id) {
      if (account) localStorage.setItem(storageKey('account', state.ctx.profile.id), account.id);
      else localStorage.removeItem(storageKey('account', state.ctx.profile.id));
    }
    await applyAccount(account);
  });

  nodes.repoSelect.addEventListener('change', () => {
    if (!state.account) return;
    const repo = nodes.repoSelect.value || null;
    state.repo = repo;
    if (repo) localStorage.setItem(storageKey('repo', state.account.id), repo);
    else localStorage.removeItem(storageKey('repo', state.account.id));
    if (
      state.conversation?.id &&
      state.conversation.selected_repository &&
      repo !== state.conversation.selected_repository
    ) {
      toast('Repositorio cambiado. El próximo mensaje abre una conversación nueva.', { type: 'info' });
    }
    updateComposer();
  });

  nodes.newConversation.addEventListener('click', newConversation);
  nodes.refreshHistory.addEventListener('click', () => loadHistory().catch(() => {}));
  nodes.composerForm.addEventListener('submit', (event) => {
    event.preventDefault();
    sendPrompt();
  });
  nodes.prompt.addEventListener('input', resizePrompt);
  nodes.prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendPrompt();
    }
  });
  nodes.actionPR.addEventListener('click', () => runQuickAction('pr'));
  nodes.actionMain.addEventListener('click', () => runQuickAction('main'));
  nodes.logout.addEventListener('click', async () => {
    await signOut();
    location.replace('login.html');
  });

  AUTH?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace('login.html');
  });
}

async function boot() {
  if (!AUTH) {
    document.body.innerHTML = '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar Supabase</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
    return;
  }
  try {
    state.ctx = await getAuthContext();
    if (!state.ctx) {
      location.replace('login.html');
      return;
    }
    state.profiles = await loadProfiles();
    state.accounts = await loadAccounts();
    state.keyStatus = await loadKeyStatus(state.accounts);
    bind();
    renderUserChip();
    renderAccountSelector();
    const selected = preferredAccountId();
    await applyAccount(state.accounts.find((account) => account.id === selected) ?? null);
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudo abrir el chat</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa las migraciones de Supabase.'))}</p>
          <a class="btn btn-primary" href="login.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
