import {
  AUTH,
  OhClient,
  RUNNING,
  START_LABELS,
  SYNC_DELAY,
  accountLabel,
  agentActivity,
  cleanBrandText,
  canUseAccount,
  confirmAction,
  conversationStatus,
  createKeyLoader,
  dbDeleteMirrorConversation,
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
  isMonitor,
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
import { mountPanels } from './panels.js';
import { mountRestaurants } from './restaurants.js';

const state = {
  ctx: null,
  accounts: [],
  account: null,
  client: null,
  keyReady: false,
  repo: null,
  reposByAccount: new Map(),
  providersByAccount: new Map(),
  profiles: [],
  history: [],
  conversation: null,
  events: new Map(),
  starting: false,
  sending: false,
  pollTimer: null,
  pollBusy: false,
  pollStale: 0,
  pollErrors: 0,
  liveRun: false,
  liveStartedAt: 0,
  latestActivity: null,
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
  reviewLink: document.getElementById('review-link'),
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
  composerStatus: document.getElementById('composer-status'),
};

function isReadonly() {
  return !state.account || !canUseAccount(state.account, state.ctx?.profile);
}

function isBusy() {
  return state.starting || state.sending || state.liveRun || RUNNING.has(state.conversation?.execution_status);
}

function setStatus(status, detail = '') {
  state.status = status ? { status, detail } : null;
  const visible = Boolean(status) && status !== 'idle' && status !== 'finished';
  nodes.status.classList.toggle('hidden', !visible);
  nodes.status.textContent = visible ? detail || conversationStatus(status) : '';
}

function scrollToBottom() {
  nodes.scroll.scrollTop = nodes.scroll.scrollHeight;
}

let resizeFrame = 0;

function resizePrompt() {
  if (resizeFrame) return;
  const run = () => {
    resizeFrame = 0;
    nodes.prompt.style.height = 'auto';
    nodes.prompt.style.height = `${Math.min(nodes.prompt.scrollHeight, 220)}px`;
  };
  resizeFrame = (window.requestAnimationFrame ?? ((callback) => setTimeout(callback, 0)))(run);
}

function renderAccountSelector() {
  const show = state.accounts.length > 1;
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

function profileForAccount(account) {
  return state.profiles.find((profile) => profile.id === account?.owner_id) ?? null;
}

// El nombre visible de una cuenta de otra persona es su nombre de perfil, no la
// etiqueta interna (por ejemplo, "dev1"). La cuenta propia conserva la etiqueta
// editable en Configuración, salvo cuando todavía es la genérica "Principal".
function dedupeSuperadminAccounts(accounts) {
  const seen = new Set();
  return accounts.filter((account) => {
    const key = cleanBrandText(accountName(account)).toLocaleLowerCase('es');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function accountName(account) {
  const owner = profileForAccount(account);
  const label = cleanBrandText(account?.label ?? '');
  const generic = !label || /^principal$/i.test(label) || /^dev\s*\d*$/i.test(label);
  if (owner && owner.id !== state.ctx?.profile?.id) {
    return cleanBrandText(owner.display_name || owner.email || label || 'Cuenta');
  }
  if (owner && generic) return cleanBrandText(owner.display_name || owner.email || label || 'Cuenta');
  return label || cleanBrandText(owner?.display_name || accountLabel(account));
}

function allowedAccount(account, profiles) {
  if (!account || account.is_active === false) return false;
  const owner = profiles.find((profile) => profile.id === account.owner_id);
  if (!owner || owner.is_active === false) return false;
  return owner.role === 'superadmin' || owner.role === 'dev';
}

function mainAccount() {
  const mine = state.accounts.filter((account) => account.owner_id === state.ctx?.profile?.id);
  return (
    mine.find((account) => /principal/i.test(account?.label ?? '') || account?.slug === 'principal') ??
    mine[0] ??
    null
  );
}


function repoName(repo) {
  return repo?.name || String(repo?.full_name ?? '').split('/').pop() || 'Repositorio';
}

// El proveedor forma parte del repositorio elegido. Enviarlo explícitamente
// evita que la conversación arranque con otra conexión del mismo tipo.
function repoProvider(repository = state.repo, account = state.account, fallback = null) {
  if (!repository) return null;
  const repos = account ? state.reposByAccount.get(account.id) ?? [] : [];
  const match = repos.find((repo) => repo.full_name === repository);
  return match?.git_provider ?? fallback ?? 'github';
}

function repoBranch(repository = state.repo, account = state.account) {
  if (!repository) return null;
  const repos = account ? state.reposByAccount.get(account.id) ?? [] : [];
  return repos.find((repo) => repo.full_name === repository)?.main_branch ?? null;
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

async function loadGitProviders(client, account, { force = false } = {}) {
  if (!client || !account || typeof client.gitProviders !== 'function') return [];
  if (!force && state.providersByAccount.has(account.id)) {
    return state.providersByAccount.get(account.id);
  }
  const data = await client.gitProviders();
  const items = Array.isArray(data) ? data : data?.items ?? [];
  state.providersByAccount.set(account.id, items);
  return items;
}

async function loadRepositories(epoch) {
  const account = state.account;
  const client = state.client;
  if (!account || !client || !state.keyReady) {
    renderRepoSelector();
    return;
  }
  let repos = state.reposByAccount.get(account.id);
  if (!repos) {
    try {
      const data = await client.gitRepositories();
      repos = data?.items ?? [];
      state.reposByAccount.set(account.id, repos);
    } catch (error) {
      if (epoch !== null && epoch !== applyEpoch) return;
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

async function cleanupMyDuplicateAccounts() {
  const { data, error } = await AUTH.rpc('mt_cleanup_my_duplicate_accounts');
  if (error) throw error;
  return Number(data) || 0;
}

function canUseRestaurants(profile) {
  return isSuperadmin(profile) || (profile?.is_active !== false && profile.can_restaurants === true);
}

function renderUserChip() {
  if (nodes.userEmail) nodes.userEmail.textContent = state.ctx?.profile?.display_name || state.ctx?.profile?.email || '';
  nodes.reviewLink?.classList.toggle(
    'hidden',
    !(isSuperadmin(state.ctx?.profile) || isAdmin(state.ctx?.profile) || isMonitor(state.ctx?.profile)),
  );
  nodes.configLink?.classList.toggle('hidden', !isSuperadmin(state.ctx?.profile));
}

function renderHeader() {
  const conversation = state.conversation;
  const title = cleanBrandText(conversation?.title || '');
  nodes.title.textContent = title;
  document.title = title || 'Chat · MenutechIA';
  const showAccountBox = state.accounts.length > 1;
  nodes.accountPill.classList.toggle('hidden', !state.account || showAccountBox);
  nodes.accountPill.textContent = state.account ? accountName(state.account) : '';
  nodes.readonlyBadge.classList.toggle('hidden', !isReadonly());
  nodes.autoBadge.classList.toggle(
    'hidden',
    !state.account || !canUseAccount(state.account, state.ctx?.profile) || !state.account.auto_main,
  );
  setStatus(conversation?.execution_status ?? null, conversation ? '' : '');
}

function preferredAccountId() {
  const profile = state.ctx?.profile;
  if (!profile) return null;
  if (isSuperadmin(profile)) return mainAccount()?.id ?? state.accounts[0]?.id ?? null;
  if (isAdmin(profile)) return state.accounts[0]?.id ?? null;
  return state.accounts.find((account) => account.owner_id === profile.id)?.id ?? null;
}

function canDeleteHistory() {
  return (
    isSuperadmin(state.ctx?.profile) &&
    Boolean(state.account) &&
    Boolean(state.client) &&
    state.keyReady &&
    !isReadonly()
  );
}

function renderHistory() {
  nodes.list.innerHTML = '';
  if (!state.history.length) {
    const text = isReadonly() ? 'Sin actividad registrada' : 'Sin conversaciones';
    nodes.list.append(el(`<div class="hint" style="padding: 8px 6px">${text}</div>`));
    return;
  }

  const deletable = canDeleteHistory();
  for (const item of state.history) {
    const active = state.conversation?.id === item.id ? 'active' : '';
    const meta = `${conversationStatus(item.execution_status)} · ${relativeTime(item.updated_at || item.created_at)}`;
    const row = el('<div class="conv-row"></div>');
    const node = el(`
      <button class="conv-item ${active}" type="button" data-conv="${escapeHtml(item.id)}" ${item.pending ? 'aria-disabled="true"' : ''}>
        <span class="title">${escapeHtml(cleanBrandText(item.title || 'Sin título'))}</span>
        <span class="meta">${escapeHtml(meta)}</span>
      </button>
    `);
    node.addEventListener('click', () => {
      if (!item.pending) openConversation(item.id);
    });
    row.append(node);
    if (deletable && !item.pending) {
      const remove = el(`
        <button class="conv-delete" type="button" data-delete="${escapeHtml(item.id)}"
          aria-label="Eliminar conversación" title="Eliminar conversación">Eliminar</button>
      `);
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        deleteHistoryItem(item.id, remove);
      });
      row.append(remove);
    }
    nodes.list.append(row);
  }
}

async function deleteHistoryItem(id, button) {
  if (!canDeleteHistory()) return;
  const item = state.history.find((entry) => entry.id === id);
  if (!item) return;
  if (!confirmAction('¿Eliminar esta conversación? Se borrará también su historial guardado. Esta acción no se puede deshacer.')) {
    return;
  }

  button.disabled = true;
  button.textContent = '…';
  const accountId = state.account?.id;
  const client = state.client;
  const current = state.conversation?.id === id;

  try {
    await client.deleteConversation(id);
  } catch (error) {
    if (error?.status !== 404) {
      button.disabled = false;
      button.textContent = 'Eliminar';
      toast(friendlyError(error, 'No se pudo eliminar la conversación.'), { type: 'error' });
      return;
    }
  }

  try {
    await dbDeleteMirrorConversation(accountId, id);
  } catch (error) {
    console.warn('No se pudo borrar el historial de la conversación:', error?.message ?? error);
  }

  // Si se cambió de cuenta mientras se borraba, el historial visible ya es otro.
  if (state.account?.id !== accountId) {
    toast('Conversación eliminada.', { type: 'success' });
    return;
  }

  state.history = state.history.filter((entry) => entry.id !== id);
  if (current) {
    stopPolling();
    state.conversation = null;
    state.events.clear();
    state.syncedEvents.clear();
    state.liveRun = false;
    state.latestActivity = null;
    setStatus(null);
    renderHeader();
    renderEvents();
    updateComposer();
  }
  renderHistory();
  toast('Conversación eliminada.', { type: 'success' });
}

function isGenericTitle(value) {
  const text = String(value ?? '').trim();
  return (
    !text ||
    /^(conversation|conversación)\s+[a-z0-9-]+$/i.test(text) ||
    /^(new conversation|nueva conversación|sin título)$/i.test(text)
  );
}

function conversationTitle(text) {
  const clean = cleanBrandText(
    String(text ?? '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  if (!clean) return 'Nueva conversación';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

function removePendingHistory() {
  if (!state.history.some((item) => item.pending)) return false;
  state.history = state.history.filter((item) => !item.pending);
  return true;
}

function updateHistoryConversation(conversation, status = null) {
  if (!conversation?.id) return false;
  const index = state.history.findIndex((item) => item.id === conversation.id);
  if (index < 0) return false;
  const current = state.history[index];
  const next = {
    ...current,
    ...conversation,
    ...(status ? { execution_status: status } : {}),
  };
  if (current.execution_status === next.execution_status && current.title === next.title) return false;
  state.history[index] = next;
  return true;
}

function rememberConversation(conversation) {
  if (!conversation?.id) return;
  removePendingHistory();
  const index = state.history.findIndex((item) => item.id === conversation.id);
  if (index >= 0) {
    const current = state.history[index];
    const next = { ...current, ...conversation };
    if (isGenericTitle(next.title) && current.title && !isGenericTitle(current.title)) next.title = current.title;
    state.history[index] = next;
  } else {
    state.history = [conversation, ...state.history];
  }
  renderHistory();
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

function lastUserTime(events) {
  let value = 0;
  for (const event of events) {
    if (visibleMessage(event)?.role === 'user') value = Math.max(value, timeValue(event));
  }
  return value;
}

function activityTrace(events, since) {
  const activities = [];
  for (const event of events) {
    if (timeValue(event) < since) continue;
    const activity = agentActivity(event);
    if (!activity) continue;
    const previous = activities[activities.length - 1];
    if (previous && previous.label === activity.label && previous.thought === activity.thought) continue;
    activities.push(activity);
  }
  const lastActivity = activities.length ? timeValue(activities[activities.length - 1]) : 0;
  const lastAssistant = events.reduce((value, event) => {
    return visibleMessage(event)?.role === 'assistant' ? Math.max(value, timeValue(event)) : value;
  }, 0);
  state.latestActivity = activities.length && lastAssistant <= lastActivity
    ? activities[activities.length - 1].label
    : null;
  if (!activities.length || lastAssistant > lastActivity) return null;

  const recent = activities.slice(-8);
  const node = el('<div class="activity-trace" aria-live="polite"></div>');
  if (activities.length > recent.length) {
    node.append(el('<div class="activity-line is-more"><span class="activity-text">…</span></div>'));
  }
  for (const activity of recent) {
    node.append(
      el(`
        <div class="activity-line ${activity.thought ? 'has-thought' : ''}">
          <span class="activity-dot"></span>
          <div class="activity-text">
            ${escapeHtml(activity.label)}
            ${activity.thought ? `<span class="activity-thought">${escapeHtml(activity.thought)}</span>` : ''}
          </div>
        </div>
      `),
    );
  }
  return node;
}

function renderEvents() {
  nodes.messages.innerHTML = '';
  if (!state.conversation) {
    state.latestActivity = null;
    updateTyping();
    scrollToBottom();
    return;
  }

  const events = [...state.events.values()].sort((a, b) => timeValue(a) - timeValue(b));
  const status = state.conversation.execution_status;
  const showErrors = status === 'error' || status === 'stuck' || (!hasAssistantReply(events) && !isBusy());
  const shownErrors = new Set();

  for (const event of events) {
    const kind = event.kind ?? event.type;
    if (kind === 'ErrorEvent' || kind === 'AgentErrorEvent' || kind === 'ConversationErrorEvent' || kind === 'ServerErrorEvent') {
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

  if (isBusy() && !isReadonly()) {
    const trace = activityTrace(events, lastUserTime(events));
    if (trace) nodes.messages.append(trace);
  } else {
    state.latestActivity = null;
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
  const label = state.latestActivity || 'Trabajando en tu petición…';
  if (existing) {
    const text = existing.querySelector('.typing-label');
    if (text) text.textContent = label;
    return;
  }
  nodes.messages.append(
    el(`
      <div class="typing-row" aria-live="polite" aria-label="El asistente está trabajando">
        <div class="typing-bubble"><span></span><span></span><span></span></div>
        <span class="typing-label">${escapeHtml(label)}</span>
      </div>
    `),
  );
  scrollToBottom();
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
    nodes.composerStatus.textContent = '';
    return;
  }

  nodes.send.disabled = busy || !usable;
  nodes.prompt.disabled = state.starting || !usable;
  nodes.sending.classList.toggle('visible', busy);
  nodes.repoSelect.disabled = busy || !state.keyReady;
  nodes.composerStatus.textContent = busy ? 'Trabajando…' : '';
  updateTyping();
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
    const pending = state.starting ? state.history.filter((item) => item.pending) : [];
    const hints = new Map(
      state.history
        .filter((item) => !item.pending && !isGenericTitle(item.title))
        .map((item) => [item.id, item.title]),
    );
    const items = (data?.items ?? []).map((item) => {
      const hint = hints.get(item.id);
      return hint && isGenericTitle(item.title) ? { ...item, title: hint } : item;
    });
    state.history = [...pending, ...items.filter((item) => !pending.some((entry) => entry.id === item.id))];
    renderHistory();
    if (epoch === null || epoch === applyEpoch) syncHistorySummaries().catch(() => {});
  } catch (error) {
    if (epoch !== null && epoch !== applyEpoch) return;
    toast(friendlyError(error, 'No se pudo cargar el historial.'), { type: 'error' });
  }
}

async function syncHistorySummaries() {
  if (!canUseAccount(state.account, state.ctx?.profile) || !state.account || !state.history.length) return;
  const rows = state.history.filter((item) => !item.pending).slice(0, 40).map((item) => ({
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

async function openConversation(id, { live = false } = {}) {
  if (!state.account) return;
  if (isReadonly()) {
    await openMirrorConversation(id);
    return;
  }
  const epoch = applyEpoch;
  const accountId = state.account.id;
  const client = state.client;
  if (!client) return;

  stopPolling();
  state.pollStale = 0;
  state.pollErrors = 0;
  try {
    const items = await client.getConversation(id);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    const conversation = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
    if (!conversation?.id) throw new Error('Conversación no encontrada.');
    const previousTitle = state.conversation?.title;
    if (isGenericTitle(conversation.title) && previousTitle && !isGenericTitle(previousTitle)) {
      conversation.title = previousTitle;
    }
    state.conversation = conversation;
    state.syncedEvents.clear();
    const pending = live
      ? [...state.events.values()].filter((event) => String(event.id ?? '').startsWith('local-'))
      : [];
    state.events.clear();
    for (const event of pending) state.events.set(event.id, event);
    rememberConversation(conversation);
    if (conversation.selected_repository) {
      state.repo = conversation.selected_repository;
      localStorage.setItem(storageKey('repo', state.account.id), state.repo);
    }
    renderRepoSelector();
    renderHeader();

    const events = await client.searchEvents(id);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    mergeEvents(events?.items);
    state.liveRun = live || RUNNING.has(conversation.execution_status);
    state.liveStartedAt = state.liveRun ? Date.now() : 0;
    renderHistory();
    renderEvents();
    updateComposer();

    if (state.liveRun) startPolling();
    else queueMirrorSync();
  } catch (error) {
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    state.liveRun = false;
    if (removePendingHistory()) {
      if (String(state.conversation?.id ?? '').startsWith('pending-')) state.conversation = null;
      renderHeader();
      renderHistory();
      renderEvents();
      updateComposer();
    }
    toast(friendlyError(error, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

async function openMirrorConversation(id) {
  const item = state.history.find((entry) => entry.id === id);
  if (!item?.mirrorId) {
    toast('No se encontró la conversación en el espejo.', { type: 'error' });
    return;
  }
  const epoch = applyEpoch;
  const accountId = state.account?.id;

  try {
    const rows = await dbLoadMirrorMessages(item.mirrorId);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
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
    renderHeader();
    renderHistory();
    renderEvents();
    updateComposer();
  } catch (error) {
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    toast(friendlyError(error, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
  state.pollBusy = false;
}

function addLocalUserMessage(text) {
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  state.events.set(id, {
    id,
    kind: 'MessageEvent',
    source: 'user',
    llm_message: { role: 'user', content: [{ type: 'text', text }] },
    timestamp: new Date().toISOString(),
  });
  return id;
}

function mergeEvents(items) {
  let added = 0;
  for (const event of items ?? []) {
    if (!event?.id || state.events.has(event.id)) continue;
    const message = visibleMessage(event);
    if (message?.role === 'user') {
      for (const [key, existing] of state.events) {
        if (!key.startsWith('local-')) continue;
        const local = visibleMessage(existing);
        if (local?.role === 'user' && local.text === message.text) state.events.delete(key);
      }
    }
    state.events.set(event.id, event);
    added += 1;
  }
  if (added) queueMirrorSync();
  return added;
}

function sortedEvents() {
  return [...state.events.values()].sort((a, b) => timeValue(a) - timeValue(b));
}

function hasAssistantReply(events = sortedEvents()) {
  let lastUser = -1;
  events.forEach((event, index) => {
    if (visibleMessage(event)?.role === 'user') lastUser = index;
  });
  if (lastUser < 0) return false;
  return events.slice(lastUser + 1).some((event) => visibleMessage(event)?.role === 'assistant');
}

function schedulePoll(delay) {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(pollConversation, delay);
}

async function pollConversation() {
  state.pollTimer = null;
  if (state.pollBusy) return;
  if (!state.conversation?.id || isReadonly() || !state.client) {
    stopPolling();
    state.liveRun = false;
    state.liveStartedAt = 0;
    return;
  }

  const epoch = applyEpoch;
  const conversationId = state.conversation.id;
  const client = state.client;
  const latest = [...state.events.values()].reduce((value, event) => {
    return String(event.id ?? '').startsWith('local-') ? value : Math.max(value, timeValue(event));
  }, 0);
  const since = latest ? new Date(latest - 1000).toISOString() : null;
  state.pollBusy = true;
  try {
    const [conversationResult, eventsResult] = await Promise.allSettled([
      client.getConversation(conversationId),
      client.searchEvents(conversationId, { since }),
    ]);
    if (epoch !== applyEpoch || state.conversation?.id !== conversationId) {
      state.pollBusy = false;
      return;
    }

    if (conversationResult.status === 'fulfilled') {
      const items = conversationResult.value;
      const fresh = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
      if (fresh) {
        const previous = state.conversation;
        state.conversation = { ...previous, ...fresh };
        if (isGenericTitle(state.conversation.title) && previous.title && !isGenericTitle(previous.title)) {
          state.conversation.title = previous.title;
        }
        if (
          fresh.execution_status !== previous.execution_status ||
          fresh.title !== previous.title ||
          fresh.sandbox_status !== previous.sandbox_status
        ) {
          if (updateHistoryConversation(state.conversation)) renderHistory();
          renderHeader();
          updateComposer();
        }
      }
    }

    let added = 0;
    if (eventsResult.status === 'fulfilled') {
      added = mergeEvents(eventsResult.value?.items);
      if (added) renderEvents();
    }

    if (conversationResult.status === 'rejected' && eventsResult.status === 'rejected') {
      throw conversationResult.reason ?? eventsResult.reason;
    }

    const status = state.conversation?.execution_status;
    const active =
      RUNNING.has(status) || status === 'starting' || state.sending || state.starting;
    const answered = hasAssistantReply();
    const failed = status === 'error' || status === 'stuck';

    if (!active && !added) state.pollStale += 1;
    else state.pollStale = 0;

    const timedOut =
      state.liveRun &&
      state.liveStartedAt > 0 &&
      Date.now() - state.liveStartedAt > 10 * 60 * 1000;

    // Mientras el usuario espera una respuesta, el sondeo no se detiene por
    // unos segundos sin eventos: el entorno puede tardar en arrancar.
    const finished =
      !active &&
      (failed
        ? state.pollStale >= 3
        : answered
          ? state.pollStale >= 4
          : !state.liveRun
            ? state.pollStale >= 8
            : timedOut);

    if (finished) {
      stopPolling();
      state.liveRun = false;
      state.liveStartedAt = 0;
      state.latestActivity = null;
      renderEvents();
      updateComposer();
      loadHistory().catch(() => {});
      queueMirrorSync();
      return;
    }

    state.pollErrors = 0;
    state.pollBusy = false;
    schedulePoll(active || state.liveRun ? 700 : 2500);
  } catch (error) {
    state.pollBusy = false;
    state.pollErrors += 1;
    if (state.pollErrors >= 4) {
      stopPolling();
      state.liveRun = false;
      state.liveStartedAt = 0;
      state.latestActivity = null;
      renderEvents();
      updateComposer();
      toast(friendlyError(error, 'No se pudo actualizar la conversación.'), { type: 'error' });
      return;
    }
    schedulePoll(state.liveRun ? 1000 : 2500);
  }
}

function startPolling() {
  stopPolling();
  state.pollStale = 0;
  state.pollErrors = 0;
  schedulePoll(0);
}

function buildSystemSuffix(account = state.account) {
  const base =
    'Responde siempre en español, con un tono natural y cercano, como un compañero de trabajo. Antes de empezar, di en una frase qué vas a revisar. Mientras trabajas, ve contando en mensajes muy breves qué estás haciendo y qué archivos tocas, sin mostrar rutas absolutas, comandos, bloques de código ni salidas de terminal; no esperes al final para explicarlo. Al terminar, cuenta en pocas líneas qué hiciste, qué cambió y el resultado. Si algo falló, dilo con claridad y no afirmes que una propuesta existe si no pudiste subir la rama o abrirla. Si el repositorio rechaza la escritura, intenta crear un fork en la cuenta conectada y abre la propuesta desde ese fork; si tampoco puedes, explica exactamente qué permiso falta. No te refieras a ti mismo con el nombre de la plataforma: di "el asistente". Puedes nombrar servicios o herramientas concretas (por ejemplo, Supabase, Cloudinary o GitHub) cuando sean necesarios para explicar un cambio o indicar un paso. Para el resto, di "el proyecto" y "tu cuenta".';
  if (account?.auto_main) {
    return `${base} Al terminar, guarda los cambios y súbelos directamente a la rama principal. No abras una propuesta de cambios. Resume lo que hiciste.`;
  }
  return `${base} No abras una propuesta de cambios ni subas a la rama principal por tu cuenta. Cuando termines, pregunta de forma natural si la persona quiere que prepares la propuesta de cambios (PR) y espera su respuesta. Si dice que sí, prepárala.`;
}

async function waitForConversation(client, taskId, epoch, accountId) {
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    if (epoch !== applyEpoch || state.account?.id !== accountId) return null;
    const tasks = await client.startTask(taskId);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return null;
    const task = Array.isArray(tasks) ? tasks.find((item) => item.id === taskId) ?? tasks[0] : tasks;
    setStatus(task?.status === 'READY' ? 'idle' : 'running', START_LABELS[task?.status] ?? task?.status);
    if (task?.status === 'READY' && task.app_conversation_id) return task.app_conversation_id;
    if (task?.status === 'ERROR') throw new Error(task.detail ?? 'No se pudo empezar la conversación.');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('La preparación tardó demasiado. Inténtalo de nuevo.');
}

async function startNewConversation(text) {
  if (!state.client || isReadonly()) return;
  const epoch = applyEpoch;
  const account = state.account;
  const accountId = account?.id;
  const client = state.client;
  const repository = state.repo || account?.default_repository || null;
  if (!repository) return;
  const provider = repoProvider(repository, account, state.conversation?.git_provider);
  const branch = repoBranch(repository, account);

  const expectedLogin = String(account.github_login ?? '').replace(/^@/, '').toLowerCase();
  if (expectedLogin) {
    const info = await client.gitInfo().catch(() => null);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    if (info?.login && info.login.toLowerCase() !== expectedLogin) {
      toast(
        `La clave de esta tarjeta es de @${info.login}, no de @${expectedLogin}. Corrige la clave en Configuración.`,
        { type: 'error', timeout: 9000 },
      );
      return;
    }
  }

  let providerId = null;
  if (provider) {
    let providers = null;
    try {
      providers = await loadGitProviders(client, account, { force: true });
    } catch {
      providers = state.providersByAccount.get(account.id) ?? [];
    }
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    const matches = providers.filter((item) => item.provider_type === provider);
    const ready = matches.filter((item) => item.connected && !item.needs_reconnect);
    if (!ready.length && matches.length) {
      toast('La conexión de repositorios de esta cuenta no está activa. Vuelve a conectarla en Configuración.', {
        type: 'error',
      });
      return;
    }
    const selectedId = account.git_provider_id == null ? null : Number(account.git_provider_id);
    if (selectedId) {
      if (ready.length && !ready.some((item) => item.id === selectedId)) {
        toast('La conexión elegida para esta cuenta no está activa. Revísala en Configuración.', { type: 'error' });
        return;
      }
      providerId = selectedId;
    } else if (ready.length === 1) {
      providerId = ready[0].id;
    } else if (ready.length > 1) {
      providerId = ready[ready.length - 1].id;
    }
  }

  state.starting = true;
  state.sending = false;
  state.liveRun = true;
  state.liveStartedAt = Date.now();
  state.latestActivity = null;
  state.pollStale = 0;
  state.events.clear();
  state.syncedEvents.clear();

  addLocalUserMessage(text);
  const pendingId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const title = conversationTitle(text);
  const pendingItem = {
    id: pendingId,
    title,
    execution_status: 'running',
    selected_repository: repository,
    updated_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    pending: true,
  };
  state.history = [pendingItem, ...state.history.filter((item) => !item.pending)];
  state.conversation = {
    id: pendingId,
    title,
    execution_status: 'running',
    selected_repository: repository,
  };
  setStatus('starting', 'Preparando…');
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();

  try {
    const task = await client.startConversation({
      initial_message: { role: 'user', content: [{ type: 'text', text }], run: true },
      selected_repository: repository,
      ...(provider ? { git_provider: provider } : {}),
      ...(providerId ? { git_provider_id: providerId } : {}),
      ...(branch ? { selected_branch: branch } : {}),
      system_message_suffix: buildSystemSuffix(account),
    });
    if (epoch !== applyEpoch || state.account?.id !== accountId) {
      state.starting = false;
      state.liveRun = false;
      return;
    }
    const conversationId =
      task?.app_conversation_id ?? (await waitForConversation(client, task?.id, epoch, accountId));
    if (!conversationId) {
      state.starting = false;
      state.liveRun = false;
      state.liveStartedAt = 0;
      removePendingHistory();
      renderHistory();
      return;
    }
    state.starting = false;
    await openConversation(conversationId, { live: true });
    queueMirrorSync();
  } catch (error) {
    if (epoch !== applyEpoch || state.account?.id !== accountId) {
      state.starting = false;
      state.liveRun = false;
      return;
    }
    state.conversation = null;
    state.events.clear();
    state.starting = false;
    state.liveRun = false;
    state.liveStartedAt = 0;
    state.latestActivity = null;
    removePendingHistory();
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

function sandboxStateError(error) {
  const message = String(error?.message || '');
  if (/sandbox is paused|sandbox.*paused/i.test(message)) return 'paused';
  if (/sandbox is starting|sandbox.*starting|not running/i.test(message)) return 'starting';
  return null;
}

async function refreshConversation(client, id, epoch, accountId) {
  try {
    const items = await client.getConversation(id);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return null;
    const conversation = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
    if (conversation?.id && state.conversation?.id === conversation.id) state.conversation = conversation;
    return conversation;
  } catch {
    return null;
  }
}

async function waitForSandbox(client, conversationId, epoch, accountId, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (epoch !== applyEpoch || state.account?.id !== accountId) return false;
    const conversation = await refreshConversation(client, conversationId, epoch, accountId);
    const status = String(conversation?.sandbox_status || '').toUpperCase();
    if (!status) return true;
    if (status === 'RUNNING') return true;
    if (status === 'ERROR' || status === 'MISSING') return false;
  }
  return true;
}

async function sendMessageWithResume(client, conversationId, text, conversation, epoch, accountId) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await client.sendMessage(conversationId, text);
    } catch (error) {
      lastError = error;
      const sandboxState = sandboxStateError(error);
      if (!sandboxState) throw error;
      let current = conversation;
      if (!current?.sandbox_id) {
        const fromMessage = String(error?.message || '').match(/sandboxes\/([A-Za-z0-9_-]+)\/resume/);
        if (fromMessage) current = { ...current, sandbox_id: fromMessage[1] };
        else current = await refreshConversation(client, conversationId, epoch, accountId);
      }
      if (sandboxState === 'paused') {
        if (!current?.sandbox_id || typeof client.resumeSandbox !== 'function') throw error;
        await client.resumeSandbox(current.sandbox_id);
      }
      const ready = await waitForSandbox(client, conversationId, epoch, accountId);
      if (!ready) {
        throw new Error('El entorno de esta conversación no está disponible. Inicia una conversación nueva.');
      }
    }
  }
  throw lastError;
}

async function sendText(text) {
  if (!state.conversation?.id || !state.client || !canUseAccount(state.account, state.ctx?.profile)) return;
  const epoch = applyEpoch;
  const accountId = state.account?.id;
  const conversationId = state.conversation.id;
  const client = state.client;
  const previous = state.conversation.execution_status;
  const localId = addLocalUserMessage(text);
  state.sending = true;
  state.liveRun = true;
  state.liveStartedAt = Date.now();
  state.latestActivity = null;
  state.pollStale = 0;
  state.conversation.execution_status = 'running';
  state.conversation.updated_at = new Date().toISOString();
  if (updateHistoryConversation(state.conversation, 'running')) renderHistory();
  renderHeader();
  renderEvents();
  updateComposer();

  try {
    await sendMessageWithResume(client, conversationId, text, state.conversation, epoch, accountId);
  } catch (error) {
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    state.events.delete(localId);
    state.conversation.execution_status = previous ?? 'idle';
    if (updateHistoryConversation(state.conversation, previous ?? 'idle')) renderHistory();
    state.liveRun = false;
    state.liveStartedAt = 0;
    toast(friendlyError(error, 'No se pudo enviar el mensaje.'), { type: 'error' });
    setStatus('error', friendlyError(error, 'No se pudo enviar el mensaje.'));
    state.sending = false;
    renderEvents();
    updateComposer();
    return;
  }

  if (epoch !== applyEpoch || state.account?.id !== accountId) return;
  startPolling();
  try {
    const events = await client.searchEvents(conversationId);
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    mergeEvents(events?.items);
    renderEvents();
  } catch {
    // El sondeo sigue intentando traer los eventos.
  } finally {
    if (epoch === applyEpoch && state.account?.id === accountId) {
      state.sending = false;
      updateComposer();
    }
  }
}

async function sendPrompt() {
  if (isReadonly() || !canUseAccount(state.account, state.ctx?.profile)) return;
  if (!state.keyReady) {
    toast('La cuenta no está lista todavía.', { type: 'error' });
    return;
  }
  if (!state.repo && !state.account?.default_repository) {
    toast('Elige un repositorio para continuar.', { type: 'error' });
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
  removePendingHistory();
  state.starting = false;
  state.sending = false;
  state.liveRun = false;
  state.liveStartedAt = 0;
  state.latestActivity = null;
  state.pollStale = 0;
  state.pollErrors = 0;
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
  const epoch = applyEpoch;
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
    if (epoch !== applyEpoch || state.account?.id !== accountId) return;
    rows.forEach((item) => synced.add(item.oh_event_id));
  } catch (error) {
    console.warn('No se pudo sincronizar el espejo:', error?.message ?? error);
  } finally {
    if (epoch === applyEpoch && state.account?.id === accountId) state.syncing = false;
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
  state.conversation = null;
  state.events.clear();
  state.history = [];
  state.status = null;
  state.syncing = false;
  state.syncedEvents.clear();
  state.starting = false;
  state.sending = false;
  state.liveRun = false;
  state.liveStartedAt = 0;
  state.latestActivity = null;
  state.pollStale = 0;
  state.pollErrors = 0;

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
    const loader = createKeyLoader(account);
    state.client = new OhClient(account, loader);
    try {
      await loader();
      if (epoch !== applyEpoch) return;
      state.keyReady = true;
      renderRepoSelector();
      updateComposer();
      await Promise.all([
        loadRepositories(epoch),
        loadHistory(epoch),
        loadGitProviders(state.client, account, { force: true }).catch(() => []),
      ]);
      if (epoch !== applyEpoch) return;
    } catch {
      if (epoch !== applyEpoch) return;
      state.keyReady = false;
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
  nodes.logout.addEventListener('click', async () => {
    await signOut();
    location.replace('index.html');
  });

  AUTH?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace('index.html');
  });
}

async function boot() {
  if (!AUTH) {
    document.body.innerHTML = '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar la conexión interna</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
    return;
  }
  try {
    state.ctx = await getAuthContext();
    if (!state.ctx) {
      location.replace('index.html');
      return;
    }
    if (isMonitor(state.ctx.profile) && !canUseRestaurants(state.ctx.profile)) {
      location.replace('monitoreo.html');
      return;
    }
    if (isSuperadmin(state.ctx.profile)) await cleanupMyDuplicateAccounts().catch(() => {});
    const [nextAccounts, nextProfiles] = await Promise.all([
      loadAccounts(),
      loadProfiles().catch(() => []),
    ]);
    state.profiles = nextProfiles.length ? nextProfiles : [state.ctx.profile];
    state.accounts = nextProfiles.length
      ? nextAccounts.filter((account) => allowedAccount(account, state.profiles))
      : nextAccounts;
    if (isSuperadmin(state.ctx.profile)) state.accounts = dedupeSuperadminAccounts(state.accounts);
    if (isSuperadmin(state.ctx.profile) && !nextAccounts.some((account) => account.owner_id === state.ctx.profile.id)) {
      location.replace('configuracion.html');
      return;
    }
    bind();
    renderUserChip();
    renderAccountSelector();
    if (!isMonitor(state.ctx.profile)) mountPanels({ ctx: state.ctx }).catch(() => {});
    if (canUseRestaurants(state.ctx.profile)) mountRestaurants({ ctx: state.ctx }).catch(() => {});
    const selected = preferredAccountId();
    await applyAccount(state.accounts.find((account) => account.id === selected) ?? null);
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudo abrir el chat</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
          <a class="btn btn-primary" href="index.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
