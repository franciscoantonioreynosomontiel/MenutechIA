import { el, escapeHtml, relativeTime, toast } from './util.js';

const config = window.MENUTECH_CONFIG ?? {};
const DEFAULT_OH_BASE = config.openhandsUrl || 'https://app.all-hands.dev';
const GITHUB_SETTINGS_URL = 'https://app.all-hands.dev/settings';
const SYNC_DELAY = 1200;

const ROLE_LABELS = {
  superadmin: 'Superadmin',
  admin: 'Admin',
  dev: 'Dev',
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

const INTERNAL_MARKERS = [
  /<REPO_CONTEXT>/i,
  /<UNTRUSTED_CONTENT>/i,
  /BEGIN context from/i,
  /You are OpenHands/i,
  /<SYSTEM_MESSAGE>/i,
];
const INTERNAL_PREFIXES = ['please continue', 'continue please'];

const supabaseFactory = window.supabase?.createClient;
const AUTH =
  window.__MENUTECH_SUPABASE__ ??
  (config.supabaseUrl && config.supabaseAnonKey && supabaseFactory
    ? supabaseFactory(config.supabaseUrl, config.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null);

const state = {
  session: null,
  user: null,
  profile: null,
  accounts: [],
  profiles: [],
  accountSecrets: new Map(),
  account: null,
  keys: new Map(),
  autopush: false,
  repo: '',
  me: null,
  git: null,
  repos: [],
  conversation: null,
  events: new Map(),
  history: [],
  starting: false,
  sending: false,
  polling: null,
  keyReady: false,
  notice: '',
  entering: false,
  syncing: false,
  syncTimer: null,
  syncedEvents: new Set(),
};

let applyEpoch = 0;

const nodes = {
  authGate: document.getElementById('auth-gate'),
  loginForm: document.getElementById('login-form'),
  loginEmail: document.getElementById('login-email'),
  loginPassword: document.getElementById('login-password'),
  loginSubmit: document.getElementById('login-submit'),
  loginError: document.getElementById('login-error'),
  accountBox: document.getElementById('account-box'),
  accountSelect: document.getElementById('account-select'),
  userEmail: document.getElementById('user-email'),
  userRole: document.getElementById('user-role'),
  newConversation: document.getElementById('new-conversation'),
  refreshHistory: document.getElementById('refresh-history'),
  list: document.getElementById('conversation-list'),
  settingsOpen: document.getElementById('settings-open'),
  settingsModal: document.getElementById('settings-modal'),
  settingsEmail: document.getElementById('settings-email'),
  settingsRole: document.getElementById('settings-role'),
  settingsAccount: document.getElementById('settings-account'),
  settingsAccountNote: document.getElementById('settings-account-note'),
  settingsGithub: document.getElementById('settings-github'),
  repoSettings: document.getElementById('repo-settings'),
  readonlySettings: document.getElementById('readonly-settings'),
  superadminSettings: document.getElementById('superadmin-settings'),
  repoSearch: document.getElementById('repo-search'),
  repoOptions: document.getElementById('repo-options'),
  autoMain: document.getElementById('auto-main'),
  userList: document.getElementById('user-list'),
  keyList: document.getElementById('key-list'),
  logout: document.getElementById('logout'),
  settingsDone: document.getElementById('settings-done'),
  title: document.getElementById('conv-title'),
  readonlyBadge: document.getElementById('readonly-badge'),
  autoBadge: document.getElementById('auto-badge'),
  status: document.getElementById('run-status'),
  scroll: document.getElementById('chat-scroll'),
  messages: document.getElementById('messages'),
  prompt: document.getElementById('prompt'),
  send: document.getElementById('send'),
  composerForm: document.getElementById('composer-form'),
  composer: document.getElementById('composer'),
  sending: document.getElementById('sending'),
  quickActions: document.getElementById('quick-actions'),
  actionPR: document.getElementById('action-pr'),
  actionMain: document.getElementById('action-main'),
  composerStatus: document.getElementById('composer-status'),
  readonlyBar: document.getElementById('readonly-bar'),
};

/* ----------------------------- helpers ------------------------------- */
function role() {
  return state.profile?.role ?? 'dev';
}

function isSuperadmin() {
  return role() === 'superadmin';
}

function isAdmin() {
  return role() === 'admin';
}

function canUseAccount(account = state.account) {
  if (!account) return false;
  if (role() === 'superadmin') return true;
  return account.owner_id === state.user?.id;
}

function isReadonly() {
  return Boolean(state.account) && !canUseAccount();
}

function ownerOf(account) {
  if (!account) return null;
  return state.profiles.find((profile) => profile.id === account.owner_id) ?? null;
}

function storageKey(kind, accountId) {
  return `menutech.${kind}.${accountId}`;
}

function friendlyError(error, fallback = 'Ocurrió un error.') {
  const message = String(error?.message ?? error ?? '').trim();
  if (!message) return fallback;
  if (/invalid login credentials/i.test(message)) return 'Correo o contraseña incorrectos.';
  if (/email not confirmed/i.test(message)) return 'Confirma tu correo antes de entrar.';
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.';
  }
  if (/row-level security|permission denied/i.test(message)) {
    return 'No tienes permiso para esta acción.';
  }
  if (/agent error|internal server error|bad gateway|service unavailable/i.test(message)) {
    return 'OpenHands no pudo completar la tarea. Revisa el crédito de la cuenta y la conexión de GitHub.';
  }
  if (/relation .* does not exist|Could not find the table|schema cache/i.test(message)) {
    return 'Falta ejecutar la migración de Supabase: supabase/migrations/001_menutech_multiuser.sql.';
  }
  if (/function .* does not exist|Could not find the function/i.test(message)) {
    return 'Falta ejecutar la migración de Supabase (funciones mt_*).';
  }
  return message;
}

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

function visibleMessage(event) {
  const messageRole = event.llm_message?.role ?? event.source;
  const isUser = messageRole === 'user';
  const isAgent = messageRole === 'agent' || messageRole === 'assistant';
  if (!isUser && !isAgent) return null;
  let text = textFromContent(event.llm_message?.content) || textFromContent(event.extended_content);
  if (isAgent) text = cleanAgentText(text);
  if (isInternalMessage(text) || !text.trim()) return null;
  return { role: isAgent ? 'assistant' : 'user', text };
}

function statusLabel(status) {
  const map = {
    starting: 'Iniciando',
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

function timeValue(event) {
  const raw = event?.timestamp ?? event?.created_at ?? event?.createdAt ?? 0;
  const value = new Date(raw).getTime();
  return Number.isNaN(value) ? 0 : value;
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

function resizePrompt() {
  nodes.prompt.style.height = 'auto';
  nodes.prompt.style.height = `${Math.min(nodes.prompt.scrollHeight, 220)}px`;
}

/* ------------------------------- API --------------------------------- */
async function ensureKey(account = state.account) {
  if (!account) throw new Error('No hay una cuenta de OpenHands seleccionada.');
  if (state.keys.has(account.id)) return state.keys.get(account.id);
  const { data, error } = await AUTH.rpc('mt_account_key', { p_account_id: account.id });
  if (error) throw error;
  if (!data) throw new Error('La cuenta no tiene clave de OpenHands configurada.');
  state.keys.set(account.id, data);
  return data;
}

async function oh(path, { method = 'GET', body } = {}) {
  const account = state.account;
  if (!account) throw new Error('No hay una cuenta de OpenHands seleccionada.');
  if (!canUseAccount(account)) throw new Error('Tu rol es de solo lectura.');

  const base = (account.base_url || DEFAULT_OH_BASE).replace(/\/$/, '');

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const key = await ensureKey(account);
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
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

    if (response.status === 401 && attempt === 0) {
      state.keys.delete(account.id);
      continue;
    }

    if (!response.ok) {
      const detail = data?.detail ?? data?.message ?? data?.error ?? response.statusText;
      const message = typeof detail === 'string' ? detail : JSON.stringify(detail);
      const error = new Error(
        response.status === 401 ? 'La clave de OpenHands no es válida o ha caducado.' : message,
      );
      error.status = response.status;
      throw error;
    }
    return data;
  }

  throw new Error('La clave de OpenHands no es válida o ha caducado.');
}

const usersMe = () => oh('/api/v1/users/me');
const gitInfo = () => oh('/api/v1/users/git-info');
const gitRepositories = () => oh('/api/v1/git/repositories/search?provider=github&limit=100');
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

/* --------------------------- Supabase data --------------------------- */
async function ensureProfile(user) {
  const { data, error } = await AUTH.from('mt_profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  if (data) return data;

  const payload = {
    id: user.id,
    email: user.email ?? null,
    display_name: user.user_metadata?.full_name ?? user.email ?? null,
    role: 'dev',
  };
  const { data: created, error: insertError } = await AUTH.from('mt_profiles')
    .insert(payload)
    .select('*')
    .single();
  if (insertError) throw insertError;
  return created;
}

async function loadProfiles() {
  const { data, error } = await AUTH.from('mt_profiles')
    .select('id,email,display_name,role')
    .order('created_at', { ascending: true });
  if (error) throw error;
  state.profiles = data ?? [];
}

async function loadAccounts() {
  const { data, error } = await AUTH.from('mt_openhands_accounts')
    .select('id,label,owner_id,base_url,github_login,is_active,created_at')
    .eq('is_active', true)
    .order('created_at', { ascending: true });
  if (error) throw error;
  state.accounts = data ?? [];
}

async function loadAccountSecrets() {
  const { data, error } = await AUTH.from('mt_openhands_accounts').select('id,vault_secret_name');
  if (error) throw error;
  state.accountSecrets = new Map((data ?? []).map((row) => [row.id, row.vault_secret_name]));
}

async function refreshAccessData() {
  await loadProfiles();
  await loadAccounts();
  if (isSuperadmin()) await loadAccountSecrets();
  else state.accountSecrets = new Map();
  renderAccountSelector();
  renderUserChip();
}

function preferredAccountId() {
  if (!state.accounts.length) return null;
  if (role() === 'dev') {
    return state.accounts.find((account) => account.owner_id === state.user?.id)?.id ?? state.accounts[0].id;
  }
  const saved = state.user ? localStorage.getItem(`menutech.account.${state.user.id}`) : null;
  if (saved && state.accounts.some((account) => account.id === saved)) return saved;
  return state.accounts[0].id;
}

function loadAccountPrefs(account) {
  state.autopush = account
    ? localStorage.getItem(storageKey('autopush', account.id)) === '1'
    : false;
  state.repo = account ? localStorage.getItem(storageKey('repo', account.id)) || '' : '';
}

/* ----------------------------- historial ----------------------------- */
async function loadGit(epoch = null) {
  try {
    const info = await gitInfo();
    if (epoch !== null && epoch !== applyEpoch) return;
    state.git = info;
  } catch {
    if (epoch !== null && epoch !== applyEpoch) return;
    state.git = null;
  }

  if (state.git?.login) {
    try {
      const data = await gitRepositories();
      if (epoch !== null && epoch !== applyEpoch) return;
      state.repos = (data?.items ?? [])
        .slice()
        .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
    } catch {
      if (epoch !== null && epoch !== applyEpoch) return;
      state.repos = [];
    }
  } else {
    state.repos = [];
  }

  if (epoch !== null && epoch !== applyEpoch) return;
  if (state.repo && state.repos.length && !state.repos.some((repo) => repo.full_name === state.repo)) {
    state.repo = '';
    if (state.account) localStorage.removeItem(storageKey('repo', state.account.id));
  }
  renderRepoOptions(nodes.repoSearch.value);
}

async function loadHistory(epoch = null) {
  if (!state.account) return;
  if (isReadonly()) {
    await loadMirrorHistory(epoch);
    return;
  }
  try {
    const data = await searchConversations();
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = data?.items ?? [];
    renderHistory();
    if (epoch === null || epoch === applyEpoch) syncHistorySummaries().catch(() => {});
  } catch (err) {
    if (epoch !== null && epoch !== applyEpoch) return;
    toast(friendlyError(err, 'No se pudo cargar el historial.'), { type: 'error' });
  }
}

async function syncHistorySummaries() {
  if (!canUseAccount() || !state.account || !state.history.length) return;
  const accountId = state.account.id;
  const rows = state.history.slice(0, 40).map((item) => ({
    account_id: accountId,
    oh_conversation_id: item.id,
    title: item.title ? String(item.title).slice(0, 200) : null,
    execution_status: item.execution_status ?? null,
    updated_at: item.updated_at || new Date().toISOString(),
  }));
  const { error } = await AUTH.from('mt_conversations').upsert(rows, {
    onConflict: 'account_id,oh_conversation_id',
  });
  if (error) throw error;
}

async function loadMirrorHistory(epoch = null) {
  if (!state.account) {
    state.history = [];
    renderHistory();
    return;
  }
  try {
    const { data, error } = await AUTH.from('mt_conversations')
      .select('id,oh_conversation_id,title,execution_status,selected_repository,updated_at,created_at')
      .eq('account_id', state.account.id)
      .order('updated_at', { ascending: false })
      .limit(40);
    if (error) throw error;
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = (data ?? []).map((row) => ({
      id: row.oh_conversation_id,
      mirrorId: row.id,
      title: row.title,
      execution_status: row.execution_status,
      selected_repository: row.selected_repository,
      updated_at: row.updated_at,
      created_at: row.created_at,
    }));
    renderHistory();
  } catch (err) {
    if (epoch !== null && epoch !== applyEpoch) return;
    state.history = [];
    renderHistory();
    toast(friendlyError(err, 'No se pudo cargar la actividad.'), { type: 'error' });
  }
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
    const meta = `${item.execution_status ? statusLabel(item.execution_status) : 'Listo'} · ${relativeTime(item.updated_at || item.created_at)}`;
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

async function openConversation(id) {
  if (!state.account) return;
  if (isReadonly()) {
    await openMirrorConversation(id);
    return;
  }

  stopPolling();
  try {
    const items = await getConversation(id);
    const conversation = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
    if (!conversation?.id) throw new Error('Conversación no encontrada.');
    state.conversation = conversation;
    state.syncedEvents.clear();
    state.events.clear();
    state.notice = '';
    renderHeader();

    const events = await searchEvents(id);
    mergeEvents(events?.items);
    renderHistory();
    renderEvents();
    updateComposer();

    if (RUNNING.has(conversation.execution_status)) startPolling();
    else queueMirrorSync();
  } catch (err) {
    toast(friendlyError(err, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

async function openMirrorConversation(id) {
  const item = state.history.find((entry) => entry.id === id);
  if (!item?.mirrorId) {
    toast('No se encontró la conversación en el espejo.', { type: 'error' });
    return;
  }

  try {
    const { data: conversation, error: convError } = await AUTH.from('mt_conversations')
      .select('*')
      .eq('id', item.mirrorId)
      .single();
    if (convError) throw convError;

    const { data: rows, error: msgError } = await AUTH.from('mt_messages')
      .select('*')
      .eq('conversation_id', item.mirrorId)
      .order('created_at', { ascending: true });
    if (msgError) throw msgError;

    state.conversation = {
      id: conversation.oh_conversation_id,
      title: conversation.title,
      execution_status: conversation.execution_status,
      selected_repository: conversation.selected_repository,
      updated_at: conversation.updated_at,
    };
    state.events.clear();
    for (const row of rows ?? []) {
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
  } catch (err) {
    toast(friendlyError(err, 'No se pudo abrir la conversación.'), { type: 'error' });
  }
}

/* ----------------------------- polling ------------------------------- */
function stopPolling() {
  if (state.polling) {
    clearInterval(state.polling);
    state.polling = null;
  }
}

function startPolling() {
  stopPolling();
  state.polling = setInterval(async () => {
    if (!state.conversation?.id || isReadonly()) return;
    try {
      const items = await getConversation(state.conversation.id);
      const fresh = Array.isArray(items) ? items[0] : items?.items?.[0] ?? items;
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
        queueMirrorSync();
      }
    } catch (err) {
      stopPolling();
      toast(friendlyError(err, 'No se pudo actualizar la conversación.'), { type: 'error' });
    }
  }, 3000);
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

function buildSystemSuffix() {
  const base =
    'Responde siempre en español, con un tono natural y cercano. Al terminar una tarea, cuenta en pocas líneas qué hiciste y el resultado. No muestres salidas de terminal, bloques de código, rutas del repositorio ni detalles internos del entorno.';
  if (state.autopush) {
    return `${base} Al terminar, haz commit de los cambios y súbelos directamente a la rama principal con git push origin HEAD:main (usa master si es la rama principal). No crees ramas nuevas ni Pull Requests.`;
  }
  return `${base} Deja los cambios guardados en el espacio de trabajo y espera la siguiente instrucción. Si el usuario pide un Pull Request, publícalo entonces.`;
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

/* ----------------------------- acciones ------------------------------ */
async function startNewConversation(text) {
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
  state.conversation = { id: null, title: text.slice(0, 80), execution_status: 'starting' };
  setStatus('starting', 'Preparando…');
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();

  try {
    const task = await startConversation({
      initial_message: { role: 'user', content: [{ type: 'text', text }], run: true },
      ...(state.repo ? { selected_repository: state.repo } : {}),
      system_message_suffix: buildSystemSuffix(),
    });
    const conversationId = task?.app_conversation_id ?? (await waitForConversation(task?.id));
    if (!conversationId) throw new Error('No se pudo crear la conversación.');
    state.starting = false;
    await openConversation(conversationId);
    queueMirrorSync();
  } catch (err) {
    state.conversation = null;
    state.events.clear();
    state.starting = false;
    setStatus('error', friendlyError(err, 'No se pudo empezar la conversación.'));
    toast(friendlyError(err, 'No se pudo empezar la conversación.'), { type: 'error' });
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
  if (!state.conversation?.id || !canUseAccount()) return;
  const previous = state.conversation.execution_status;
  state.sending = true;
  state.conversation.execution_status = 'running';
  renderHeader();
  updateComposer();

  try {
    await sendMessage(state.conversation.id, text);
  } catch (err) {
    state.conversation.execution_status = previous ?? 'idle';
    toast(friendlyError(err, 'No se pudo enviar el mensaje.'), { type: 'error' });
    setStatus('error', friendlyError(err, 'No se pudo enviar el mensaje.'));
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
  if (!state.conversation?.id || isBusy() || !canUseAccount()) return;
  await sendText(kind === 'pr' ? PR_REQUEST : MAIN_REQUEST);
}

async function sendPrompt() {
  if (isReadonly() || !canUseAccount()) return;
  if (!state.keyReady) {
    toast('La cuenta no tiene clave de OpenHands configurada.', { type: 'error' });
    return;
  }
  const text = nodes.prompt.value.trim();
  if (!text || isBusy()) return;
  nodes.prompt.value = '';
  resizePrompt();

  if (state.conversation?.id) {
    await sendText(text);
    return;
  }
  await startNewConversation(text);
}

function newConversation() {
  if (!canUseAccount() || !state.keyReady) return;
  stopPolling();
  clearTimeout(state.syncTimer);
  state.syncTimer = null;
  state.conversation = null;
  state.events.clear();
  state.syncedEvents.clear();
  state.notice = '';
  state.starting = false;
  state.sending = false;
  setStatus(null, '');
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();
  nodes.prompt.focus();
}

/* ------------------------------ espejo ------------------------------- */
function queueMirrorSync() {
  if (!canUseAccount() || !state.account || !state.conversation?.id) return;
  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(() => {
    syncMirror().catch(() => {});
  }, SYNC_DELAY);
}

async function syncMirror() {
  if (state.syncing || !canUseAccount() || !state.account || !state.conversation?.id) return;
  const accountId = state.account.id;
  const conversation = state.conversation;
  const repo = state.repo;
  const synced = state.syncedEvents;
  const events = [...state.events.values()];
  state.syncing = true;

  try {
    const { data: row, error } = await AUTH.from('mt_conversations')
      .upsert(
        {
          account_id: accountId,
          oh_conversation_id: conversation.id,
          title: conversation.title ? String(conversation.title).slice(0, 200) : null,
          execution_status: conversation.execution_status ?? null,
          selected_repository: repo || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'account_id,oh_conversation_id' },
      )
      .select('id')
      .single();
    if (error || !row) throw error ?? new Error('No se pudo guardar el espejo.');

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

    if (rows.length) {
      const { error: msgError } = await AUTH.from('mt_messages').upsert(rows, {
        onConflict: 'conversation_id,oh_event_id',
      });
      if (msgError) throw msgError;
      rows.forEach((item) => synced.add(item.oh_event_id));
    }
  } catch (err) {
    console.warn('No se pudo sincronizar el espejo:', err?.message ?? err);
  } finally {
    state.syncing = false;
  }
}

/* ----------------------------- render -------------------------------- */
function renderHeader() {
  const conversation = state.conversation;
  nodes.title.textContent = conversation?.title || '';
  document.title = conversation?.title || 'Chat';
  nodes.readonlyBadge.classList.toggle('hidden', !isReadonly());
  nodes.autoBadge.classList.toggle('hidden', !canUseAccount() || !state.autopush);
  setStatus(conversation?.execution_status ?? null, conversation ? undefined : '');
  updateQuickActions();
}

function friendlyAgentError(event) {
  const detail = String(event?.detail ?? event?.error ?? event?.message ?? '').toLowerCase();
  if (/credit|quota|billing|limit|payment/i.test(detail)) {
    return 'La cuenta de OpenHands no tiene crédito o alcanzó su límite.';
  }
  if (/github|repository|repo|permission|403|404/i.test(detail)) {
    return 'Revisa la conexión de GitHub y los permisos del repositorio.';
  }
  if (/branch|protected|push/i.test(detail)) {
    return 'No se pudo publicar en la rama principal. Prueba con un Pull Request.';
  }
  if (/api key|unauthorized|401/i.test(detail)) {
    return 'La clave de OpenHands no es válida o ha caducado.';
  }
  return 'El agente no pudo completar la tarea. Revisa el crédito de OpenHands y la conexión de GitHub, y vuelve a intentarlo.';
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
        el(
          `<div class="status-line"><span class="pill is-error">${escapeHtml(message)}</span></div>`,
        ),
      );
      continue;
    }
    if (kind !== 'MessageEvent') continue;
    const node = messageNode(event);
    if (node) nodes.messages.append(node);
  }

  if (!nodes.messages.children.length) {
    if (state.notice) renderNotice('No se pudo preparar la cuenta', state.notice);
    else if (isReadonly()) {
      renderNotice(
        'Sin mensajes sincronizados',
        'Este dev aún no abrió esta conversación en la app. Cuando lo haga, verás aquí el resumen limpio.',
      );
    } else renderWelcome();
  }
  updateTyping();
  scrollToBottom();
}

function renderWelcome() {
  if (state.notice) {
    renderNotice('No se pudo preparar la cuenta', state.notice);
    return;
  }
  if (!state.account) {
    renderNotice(
      'Sin cuenta de OpenHands',
      isAdmin()
        ? 'Aún no hay cuentas de devs visibles. Cuando un dev tenga su cuenta, aparecerá aquí en solo lectura.'
        : isSuperadmin()
          ? 'Crea las cuentas con supabase/seed.example.sql y guarda sus claves en Configuración.'
          : 'Pide al superadmin que asigne una cuenta de OpenHands a tu usuario.',
    );
    return;
  }
  if (isReadonly()) {
    renderNotice(
      'Solo lectura',
      'Elige una conversación de este dev en la lista para ver su actividad. No puedes enviar mensajes ni ver sus claves.',
    );
    return;
  }
  if (!state.keyReady) {
    renderNotice(
      'Cuenta sin clave',
      'El superadmin aún no configuró la clave de OpenHands para esta cuenta. Pídesela o revísala en Configuración.',
    );
    return;
  }

  const section = el(`
    <section class="welcome">
      <h2>¿Qué quieres resolver hoy?</h2>
      <p>Cuéntame el problema o la mejora. Yo trabajo en el repositorio y al terminar te resumo lo que hice.</p>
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

function renderNotice(title, text) {
  nodes.messages.append(
    el(`
      <section class="welcome">
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(text)}</p>
      </section>
    `),
  );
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
    canUseAccount() &&
    state.keyReady &&
    Boolean(state.conversation?.id) &&
    !isBusy();
  nodes.quickActions.classList.toggle('hidden', !show);
  nodes.actionPR.classList.toggle('hidden', state.autopush);
}

function updateComposer() {
  const readonly = isReadonly();
  const usable = canUseAccount() && state.keyReady;
  const busy = isBusy();

  nodes.composer.classList.toggle('hidden', readonly);
  nodes.readonlyBar.classList.toggle('hidden', !readonly);
  nodes.newConversation.classList.toggle('hidden', readonly || !canUseAccount());
  nodes.newConversation.disabled = !usable;

  if (readonly) {
    nodes.send.disabled = true;
    nodes.prompt.disabled = true;
    nodes.sending.classList.remove('visible');
    nodes.quickActions.classList.add('hidden');
    return;
  }

  nodes.send.disabled = busy || !usable;
  nodes.prompt.disabled = state.starting || !usable;
  nodes.sending.classList.toggle('visible', busy);
  updateTyping();
  updateQuickActions();
}

/* ----------------------------- cuentas ------------------------------- */
function renderAccountSelector() {
  const showBox = isSuperadmin() || isAdmin() || state.accounts.length > 1;
  nodes.accountBox.classList.toggle('hidden', !showBox);
  nodes.accountSelect.innerHTML = '';

  for (const account of state.accounts) {
    const owner = ownerOf(account);
    const label =
      (isSuperadmin() || isAdmin()) && owner?.email
        ? `${account.label} · ${owner.email}`
        : account.label;
    nodes.accountSelect.append(
      el(`<option value="${escapeHtml(account.id)}">${escapeHtml(label)}</option>`),
    );
  }
  if (state.account) nodes.accountSelect.value = state.account.id;
}

function renderUserChip() {
  nodes.userEmail.textContent = state.profile?.email ?? state.user?.email ?? '';
  nodes.userRole.textContent = state.profile ? ROLE_LABELS[role()] ?? role() : '';
}

function renderSettings() {
  if (!state.profile) return;
  nodes.settingsEmail.textContent = state.profile.email ?? state.user?.email ?? '';
  nodes.settingsRole.textContent = ROLE_LABELS[role()] ?? role();

  const account = state.account;
  const owner = ownerOf(account);
  const github = state.git?.login || account?.github_login;
  nodes.settingsAccount.textContent = account ? account.label : 'Sin cuenta';

  const bits = [];
  if (owner?.email) bits.push(owner.email);
  bits.push(github ? `@${github}` : 'GitHub sin conectar');
  if (isReadonly()) bits.push('solo lectura');
  nodes.settingsAccountNote.textContent = account
    ? bits.join(' · ')
    : 'Sin cuenta de OpenHands asignada';

  nodes.settingsGithub.classList.toggle('hidden', !account || !canUseAccount(account));
  nodes.settingsGithub.href = GITHUB_SETTINGS_URL;
  nodes.repoSettings.classList.toggle('hidden', !canUseAccount(account));
  nodes.readonlySettings.classList.toggle('hidden', !isReadonly() || !account);
  nodes.superadminSettings.classList.toggle('hidden', !isSuperadmin());
  nodes.autoMain.checked = state.autopush;

  renderRepoOptions(nodes.repoSearch.value);
  if (isSuperadmin()) {
    renderUserList();
    renderKeyList();
  }
}

function renderRepoOptions(filter = '') {
  nodes.repoOptions.innerHTML = '';
  if (!state.account || !canUseAccount()) return;

  const term = String(filter ?? '').trim().toLowerCase();
  const items = state.repos.filter((repo) =>
    String(repo.full_name ?? '').toLowerCase().includes(term),
  );

  const none = el(`
    <button class="repo-option ${state.repo ? '' : 'active'}" type="button" data-repo="">
      <span>Sin repositorio (espacio vacío)</span>
    </button>
  `);
  none.addEventListener('click', () => selectRepo(''));
  nodes.repoOptions.append(none);

  for (const repo of items) {
    const button = el(`
      <button class="repo-option ${repo.full_name === state.repo ? 'active' : ''}" type="button" data-repo="${escapeHtml(repo.full_name)}">
        <span>${escapeHtml(repo.full_name)}</span>
        <span class="side">${repo.is_public ? 'público' : 'privado'}</span>
      </button>
    `);
    button.addEventListener('click', () => selectRepo(repo.full_name));
    nodes.repoOptions.append(button);
  }
}

function selectRepo(fullName) {
  if (!state.account || !canUseAccount()) return;
  state.repo = fullName;
  localStorage.setItem(storageKey('repo', state.account.id), fullName);
  renderRepoOptions(nodes.repoSearch.value);
  renderHeader();
  renderEvents();
}

function renderUserList() {
  nodes.userList.innerHTML = '';
  const order = { superadmin: 0, admin: 1, dev: 2 };
  const profiles = [...state.profiles].sort(
    (a, b) =>
      (order[a.role] ?? 9) - (order[b.role] ?? 9) ||
      String(a.email ?? '').localeCompare(String(b.email ?? '')),
  );

  if (!profiles.length) {
    nodes.userList.append(el('<p class="hint">No hay usuarios visibles.</p>'));
    return;
  }

  for (const profile of profiles) {
    const isSelf = profile.id === state.user?.id;
    const row = el(`
      <div class="user-row">
        <div class="user-main">
          <div class="user-name">${escapeHtml(profile.display_name || profile.email || 'Usuario')}${isSelf ? ' (tú)' : ''}</div>
          <div class="user-sub">${escapeHtml(profile.email || '')}</div>
        </div>
        <select data-profile="${escapeHtml(profile.id)}" ${isSelf ? 'disabled' : ''}>
          ${['superadmin', 'admin', 'dev']
            .map(
              (item) =>
                `<option value="${item}" ${profile.role === item ? 'selected' : ''}>${ROLE_LABELS[item]}</option>`,
            )
            .join('')}
        </select>
      </div>
    `);
    const select = row.querySelector('select');
    if (!isSelf) {
      select.addEventListener('change', () => changeRole(profile, select));
    }
    nodes.userList.append(row);
  }
}

function renderKeyList() {
  nodes.keyList.innerHTML = '';
  if (!state.accounts.length) {
    nodes.keyList.append(el('<p class="hint">No hay cuentas creadas.</p>'));
    return;
  }

  for (const account of state.accounts) {
    const secretName = state.accountSecrets.get(account.id);
    if (!secretName) continue;
    const owner = ownerOf(account);
    const row = el(`
      <div class="key-row">
        <div class="key-main">
          <div class="key-name">${escapeHtml(account.label)}</div>
          <div class="key-sub">${escapeHtml(owner?.email || 'Sin dueño')} · ${escapeHtml(secretName)}</div>
        </div>
        <input type="password" placeholder="Nueva clave de OpenHands" autocomplete="new-password" data-key-input="${escapeHtml(account.id)}" />
        <button class="btn btn-sm" type="button" data-key-save="${escapeHtml(account.id)}">Guardar</button>
      </div>
    `);
    row.querySelector('[data-key-save]').addEventListener('click', () => saveKey(account, row));
    nodes.keyList.append(row);
  }

  if (!nodes.keyList.children.length) {
    nodes.keyList.append(el('<p class="hint">No se pudieron cargar los nombres de secretos.</p>'));
  }
}

async function saveKey(account, row) {
  const input = row.querySelector('input');
  const button = row.querySelector('button');
  const secretName = state.accountSecrets.get(account.id);
  const key = input?.value.trim();
  if (!secretName) {
    toast('Esta cuenta no tiene nombre de secreto.', { type: 'error' });
    return;
  }
  if (!key) {
    toast('Escribe la clave de OpenHands.', { type: 'error' });
    return;
  }

  button.disabled = true;
  button.textContent = 'Guardando…';
  try {
    const { error } = await AUTH.rpc('mt_set_secret', { p_name: secretName, p_secret: key });
    if (error) throw error;
    input.value = '';
    state.keys.delete(account.id);
    toast('Clave guardada en Vault.', { type: 'success' });
    if (state.account?.id === account.id) await applyAccount(account);
  } catch (err) {
    toast(friendlyError(err, 'No se pudo guardar la clave.'), { type: 'error' });
  } finally {
    button.disabled = false;
    button.textContent = 'Guardar';
  }
}

async function changeRole(profile, select) {
  const next = select.value;
  const previous = profile.role;
  select.disabled = true;
  try {
    const { data, error } = await AUTH.from('mt_profiles')
      .update({ role: next })
      .eq('id', profile.id)
      .select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('No se pudo cambiar el rol.');
    profile.role = next;
    toast(`Rol actualizado: ${ROLE_LABELS[next] ?? next}`, { type: 'success' });
    await refreshAccessData();
    await ensureSelectedAccount();
    renderSettings();
  } catch (err) {
    select.value = previous;
    toast(friendlyError(err, 'No se pudo cambiar el rol.'), { type: 'error' });
  } finally {
    select.disabled = false;
  }
}

async function ensureSelectedAccount() {
  if (!state.account) return;
  if (state.accounts.some((account) => account.id === state.account.id)) return;
  await applyAccount(state.accounts[0] ?? null);
}

/* ----------------------------- cuenta -------------------------------- */
async function applyAccount(account) {
  const epoch = ++applyEpoch;
  stopPolling();
  clearTimeout(state.syncTimer);
  state.syncTimer = null;
  state.account = account ?? null;
  state.conversation = null;
  state.events.clear();
  state.history = [];
  state.repos = [];
  state.git = null;
  state.me = null;
  state.notice = '';
  state.keyReady = false;
  state.syncing = false;
  state.syncedEvents.clear();
  state.starting = false;
  state.sending = false;
  loadAccountPrefs(account);

  renderHeader();
  renderHistory();
  renderAccountSelector();
  renderUserChip();
  renderSettings();
  renderEvents();
  updateComposer();

  if (!account) {
    state.notice = isSuperadmin()
      ? 'No hay cuentas de OpenHands creadas. Ejecuta supabase/seed.example.sql con tus correos para crear las tres cuentas.'
      : 'Tu usuario aún no tiene una cuenta de OpenHands asignada. Pídesela al superadmin.';
    renderEvents();
    updateComposer();
    return;
  }

  if (canUseAccount(account)) {
    try {
      const me = await usersMe();
      if (epoch !== applyEpoch) return;
      state.me = me;
      state.keyReady = true;
      await loadGit(epoch);
      if (epoch !== applyEpoch) return;
      await loadHistory(epoch);
      if (epoch !== applyEpoch) return;
      renderSettings();
    } catch (err) {
      if (epoch !== applyEpoch) return;
      state.keyReady = false;
      state.notice = friendlyError(err, 'No se pudo preparar la cuenta.');
      renderSettings();
      renderEvents();
      updateComposer();
      return;
    }
  } else {
    await loadMirrorHistory(epoch);
    if (epoch !== applyEpoch) return;
  }

  renderHeader();
  renderEvents();
  updateComposer();
}

/* ----------------------------- auth UI ------------------------------- */
function showLogin(message) {
  nodes.authGate.classList.remove('hidden');
  nodes.loginError.textContent = message ?? '';
  nodes.loginError.classList.toggle('hidden', !message);
  nodes.loginSubmit.disabled = false;
  nodes.loginSubmit.textContent = 'Entrar';
  nodes.loginEmail.focus({ preventScroll: true });
}

function resetUi() {
  applyEpoch += 1;
  stopPolling();
  clearTimeout(state.syncTimer);
  state.syncTimer = null;
  state.session = null;
  state.user = null;
  state.profile = null;
  state.accounts = [];
  state.profiles = [];
  state.accountSecrets.clear();
  state.account = null;
  state.keys.clear();
  state.autopush = false;
  state.repo = '';
  state.me = null;
  state.git = null;
  state.repos = [];
  state.conversation = null;
  state.events.clear();
  state.history = [];
  state.starting = false;
  state.sending = false;
  state.keyReady = false;
  state.notice = '';
  state.syncing = false;
  state.syncedEvents.clear();
  nodes.loginPassword.value = '';
  renderUserChip();
  renderAccountSelector();
  renderHeader();
  renderHistory();
  renderEvents();
  updateComposer();
  showLogin('');
}

async function enterSession(session) {
  if (state.entering) return;
  state.entering = true;
  try {
    state.session = session;
    state.user = session.user;
    state.profile = await ensureProfile(session.user);
    await refreshAccessData();
    nodes.authGate.classList.add('hidden');
    nodes.loginError.classList.add('hidden');
    nodes.loginPassword.value = '';
    renderUserChip();
    const accountId = preferredAccountId();
    const account = accountId
      ? state.accounts.find((item) => item.id === accountId) ?? null
      : null;
    await applyAccount(account);
  } finally {
    state.entering = false;
  }
}

async function handleLogin(event) {
  event.preventDefault();
  if (!AUTH) return;
  const email = nodes.loginEmail.value.trim();
  const password = nodes.loginPassword.value;
  if (!email || !password) {
    showLogin('Escribe tu correo y contraseña.');
    return;
  }

  nodes.loginSubmit.disabled = true;
  nodes.loginSubmit.textContent = 'Entrando…';
  nodes.loginError.classList.add('hidden');
  try {
    const { data, error } = await AUTH.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.session) throw new Error('No se pudo iniciar sesión.');
    await enterSession(data.session);
  } catch (err) {
    nodes.loginPassword.value = '';
    showLogin(friendlyError(err));
  } finally {
    nodes.loginSubmit.disabled = false;
    nodes.loginSubmit.textContent = 'Entrar';
  }
}

async function logout() {
  closeSettings();
  try {
    await AUTH?.auth?.signOut();
  } catch {
    // La sesión local se limpia igualmente.
  }
  resetUi();
}

/* ---------------------------- configuración -------------------------- */
function closeSettings() {
  nodes.settingsModal.classList.add('hidden');
}

async function openSettings() {
  if (!state.user || !AUTH) return;
  try {
    const { data: profile, error } = await AUTH.from('mt_profiles')
      .select('*')
      .eq('id', state.user.id)
      .single();
    if (!error && profile) state.profile = profile;
    await refreshAccessData();
    await ensureSelectedAccount();
  } catch (err) {
    toast(friendlyError(err, 'No se pudo actualizar la configuración.'), { type: 'error' });
  }
  renderSettings();
  nodes.settingsModal.classList.remove('hidden');
}

/* ----------------------------- eventos ------------------------------- */
function bindEvents() {
  nodes.loginForm.addEventListener('submit', handleLogin);
  nodes.accountSelect.addEventListener('change', async () => {
    if (!state.user) return;
    const id = nodes.accountSelect.value;
    if (!id) return;
    localStorage.setItem(`menutech.account.${state.user.id}`, id);
    const account = state.accounts.find((item) => item.id === id) ?? null;
    await applyAccount(account);
  });
  nodes.settingsOpen.addEventListener('click', openSettings);
  nodes.settingsDone.addEventListener('click', closeSettings);
  nodes.settingsModal
    .querySelectorAll('[data-close]')
    .forEach((button) => button.addEventListener('click', closeSettings));
  nodes.settingsModal.addEventListener('click', (event) => {
    if (event.target === nodes.settingsModal) closeSettings();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSettings();
  });
  nodes.logout.addEventListener('click', logout);
  nodes.newConversation.addEventListener('click', newConversation);
  nodes.refreshHistory.addEventListener('click', () => {
    if (state.account) loadHistory();
  });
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
  nodes.autoMain.addEventListener('change', () => {
    if (!state.account || !canUseAccount()) return;
    state.autopush = nodes.autoMain.checked;
    localStorage.setItem(storageKey('autopush', state.account.id), state.autopush ? '1' : '0');
    renderHeader();
    updateComposer();
  });
  nodes.repoSearch.addEventListener('input', () => renderRepoOptions(nodes.repoSearch.value));
  nodes.actionPR.addEventListener('click', () => runQuickAction('pr'));
  nodes.actionMain.addEventListener('click', () => runQuickAction('main'));
}

/* ------------------------------- boot -------------------------------- */
async function boot() {
  // Limpieza de la versión anterior, que guardaba la clave en el navegador.
  localStorage.removeItem('menutech.oh.key');
  localStorage.removeItem('menutech.oh.base');
  bindEvents();
  if (!AUTH) {
    showLogin('Falta configurar Supabase en docs/assets/js/config.js.');
    nodes.loginSubmit.disabled = true;
    return;
  }

  try {
    const { data, error } = await AUTH.auth.getSession();
    if (error) throw error;
    if (data.session) await enterSession(data.session);
    else showLogin('');
  } catch (err) {
    showLogin(friendlyError(err));
  }

  AUTH.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') resetUi();
    if (event === 'SIGNED_IN' && session && session.user.id !== state.user?.id) {
      setTimeout(() => {
        enterSession(session).catch((err) => showLogin(friendlyError(err)));
      }, 0);
    }
  });
}

boot();
