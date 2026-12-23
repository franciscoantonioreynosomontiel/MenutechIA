import { el, escapeHtml, relativeTime, statusLabel, toast } from './util.js';

export { el, escapeHtml, relativeTime, statusLabel, toast };

export const CONFIG = window.MENUTECH_CONFIG ?? {};
export const DEFAULT_OH_BASE = CONFIG.openhandsUrl || 'https://app.all-hands.dev';
export const GITHUB_SETTINGS_URL = 'https://app.all-hands.dev/settings';
export const SYNC_DELAY = 1200;

export const ROLE_LABELS = {
  superadmin: 'Superadmin',
  admin: 'Admin',
  dev: 'Dev',
};
export const ROLE_OPTIONS = ['dev', 'admin', 'superadmin'];

export const RUNNING = new Set(['running', 'waiting_for_confirmation', 'paused']);
export const START_LABELS = {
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

export const PR_REQUEST = 'Publica los cambios y abre un Pull Request, por favor.';
export const MAIN_REQUEST = 'Sube los cambios directamente a la rama principal, sin Pull Request, por favor.';

const INTERNAL_MARKERS = [
  /<REPO_CONTEXT>/i,
  /<UNTRUSTED_CONTENT>/i,
  /BEGIN context from/i,
  /You are OpenHands/i,
  /<SYSTEM_MESSAGE>/i,
];
const INTERNAL_PREFIXES = ['please continue', 'continue please'];

const supabaseFactory = window.supabase?.createClient;
export const AUTH =
  window.__MENUTECH_SUPABASE__ ??
  (CONFIG.supabaseUrl && CONFIG.supabaseAnonKey && supabaseFactory
    ? supabaseFactory(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null);

const projectRef = (() => {
  try {
    return new URL(CONFIG.supabaseUrl).hostname.split('.')[0];
  } catch {
    return '';
  }
})();
export const SUPABASE_USERS_URL = projectRef
  ? `https://supabase.com/dashboard/project/${projectRef}/auth/users`
  : 'https://supabase.com/dashboard';

export function roleOf(profile) {
  return profile?.role ?? 'dev';
}

export function isSuperadmin(profile) {
  return roleOf(profile) === 'superadmin';
}

export function isAdmin(profile) {
  return roleOf(profile) === 'admin';
}

export function canUseAccount(account, profile) {
  if (!account || !profile) return false;
  return isSuperadmin(profile) || account.owner_id === profile.id;
}

export function ownerOf(account, profiles) {
  if (!account?.owner_id) return null;
  return (profiles ?? []).find((profile) => profile.id === account.owner_id) ?? null;
}

export function accountLabel(account) {
  return account?.slug || account?.label || 'cuenta';
}

export function storageKey(kind, accountId) {
  return `menutech.${kind}.${accountId}`;
}

export function conversationStatus(status) {
  const extra = {
    starting: 'Preparando…',
    finished: 'Listo',
    error: 'Error',
    stuck: 'Atascada',
    waiting_for_confirmation: 'Esperando confirmación',
  };
  return extra[status] ?? statusLabel(status);
}

export function friendlyError(error, fallback = 'Ocurrió un error.') {
  const message = String(error?.message ?? error ?? '').toLowerCase();
  if (/invalid login credentials|invalid credentials/i.test(message)) {
    return 'Correo o contraseña incorrectos.';
  }
  if (/email not confirmed|not confirmed/i.test(message)) {
    return 'Confirma tu correo antes de entrar. Revisa tu bandeja de entrada.';
  }
  if (/jwt expired|invalid jwt|refresh token/i.test(message)) {
    return 'Tu sesión caducó. Vuelve a entrar.';
  }
  if (/failed to send a request to the edge function|edge function/i.test(message)) {
    return 'La función para crear usuarios no está desplegada. Crea el usuario en Supabase Authentication.';
  }
  if (/already registered|user already exists|duplicate key/i.test(message)) {
    return 'Ese usuario o identificador ya existe.';
  }
  if (/password should be at least|weak password|password is too short/i.test(message)) {
    return 'La contraseña es demasiado débil. Usa al menos 6 caracteres.';
  }
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return 'No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.';
  }
  if (/row-level security|permission denied/i.test(message)) {
    return 'No tienes permiso para esta acción.';
  }
  if (/agent error|internal server error|bad gateway|service unavailable/i.test(message)) {
    return 'OpenHands no pudo completar la tarea. Revisa el crédito de la cuenta y la conexión de GitHub.';
  }
  if (/relation .* does not exist|could not find the table|schema cache/i.test(message)) {
    return 'Falta ejecutar las migraciones de Supabase: supabase/migrations/.';
  }
  if (/function .* does not exist|could not find the function/i.test(message)) {
    return 'Falta ejecutar las migraciones de Supabase: supabase/migrations/.';
  }
  if (/api key|unauthorized|401/i.test(message)) {
    return 'La clave de OpenHands no es válida o ha caducado.';
  }
  if (/quota|credit|billing|limit/i.test(message)) {
    return 'La cuenta de OpenHands no tiene crédito o alcanzó su límite.';
  }
  return error?.message ?? fallback;
}

export function friendlyAgentError(event) {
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

export function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part?.type === 'text' || typeof part === 'string')
      .map((part) => (typeof part === 'string' ? part : part.text))
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content.text === 'string') return content.text;
  return '';
}

export function renderMarkdown(raw) {
  let text = escapeHtml(raw ?? '');
  const codeBlocks = [];
  text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, code) => {
    codeBlocks.push(code.replace(/\n$/, ''));
    return `__CODE_${codeBlocks.length - 1}__`;
  });
  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br>');
  return text.replace(/__CODE_(\d+)__/g, (_, index) => {
    const code = codeBlocks[Number(index)] ?? '';
    return `<pre class="code">${code}</pre>`;
  });
}

export function isInternalMessage(text) {
  const value = String(text ?? '').trim();
  if (!value) return true;
  if (INTERNAL_MARKERS.some((pattern) => pattern.test(value))) return true;
  const lower = value.toLowerCase();
  return INTERNAL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function cleanAgentText(raw) {
  let text = String(raw ?? '');
  text = text.replace(/```[^\n]*\n?[\s\S]*?```/g, ' ').replace(/```/g, ' ');
  text = text.replace(/`([^`\n]+)`/g, (_, code) => {
    const cleaned = code.replace(/(?:\/[\w.@-]+){2,}\/?[\w.-]*/g, (match) => {
      const parts = match.split('/').filter(Boolean);
      return parts.length ? parts[parts.length - 1] : ' ';
    });
    return cleaned ? ` ${cleaned} ` : ' ';
  });
  text = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/(?:\/[\w.@-]+){2,}\/?[\w.-]*/g, (match) => {
      const parts = match.split('/').filter(Boolean);
      return parts.length ? parts[parts.length - 1] : ' ';
    })
    .replace(/\b[A-Za-z]:\\[^\s]+/g, ' ')
    .replace(/openhands-workspace-[A-Za-z0-9_-]+/g, 'rama de trabajo')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

export function visibleMessage(event) {
  if (!event || (event.kind ?? event.type) !== 'MessageEvent') return null;
  const rawRole = event.llm_message?.role ?? event.source;
  const role = rawRole === 'user' ? 'user' : rawRole === 'agent' || rawRole === 'assistant' ? 'assistant' : null;
  if (!role) return null;
  let text = textFromContent(event.llm_message?.content ?? event.content ?? event.extended_content);
  if (role === 'assistant') text = cleanAgentText(text);
  else text = text.trim();
  if (!text || isInternalMessage(text)) return null;
  return { role, text };
}

export function timeValue(event) {
  const value = new Date(event?.timestamp ?? 0).getTime();
  return Number.isNaN(value) ? 0 : value;
}

export async function getSession() {
  if (!AUTH) throw new Error('Falta configurar Supabase en docs/assets/js/config.js.');
  const { data, error } = await AUTH.auth.getSession();
  if (error) throw error;
  return data.session ?? null;
}

export async function ensureProfile(user) {
  const { data, error } = await AUTH.from('mt_profiles')
    .select('id,email,display_name,role,created_at')
    .eq('id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (data) return data;

  const payload = {
    id: user.id,
    email: user.email ?? null,
    display_name: user.user_metadata?.full_name || user.user_metadata?.name || user.email || 'Usuario',
    role: 'dev',
  };
  const { data: created, error: insertError } = await AUTH.from('mt_profiles')
    .insert(payload)
    .select('id,email,display_name,role,created_at')
    .single();
  if (insertError) throw insertError;
  return created;
}

export async function getAuthContext() {
  const session = await getSession();
  if (!session) return null;
  const profile = await ensureProfile(session.user);
  return { session, user: session.user, profile };
}

export async function signIn(email, password) {
  if (!AUTH) throw new Error('Falta configurar Supabase.');
  const { data, error } = await AUTH.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  if (!AUTH) return;
  await AUTH.auth.signOut();
}

export async function loadProfiles() {
  const { data, error } = await AUTH.from('mt_profiles')
    .select('id,email,display_name,role,created_at')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function loadAccounts() {
  const { data, error } = await AUTH.from('mt_openhands_accounts')
    .select('id,label,slug,owner_id,base_url,github_login,default_repository,auto_main,is_active,created_at')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function loadAccountSecrets() {
  const { data, error } = await AUTH.from('mt_openhands_accounts')
    .select('id,vault_secret_name')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.id, row.vault_secret_name]));
}

export async function dbUpdateRole(profileId, nextRole) {
  const { data, error } = await AUTH.from('mt_profiles')
    .update({ role: nextRole })
    .eq('id', profileId)
    .select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('No se pudo cambiar el rol.');
}

export async function dbCreateAccount(payload) {
  const { data, error } = await AUTH.from('mt_openhands_accounts')
    .insert(payload)
    .select('id,label,slug,owner_id,base_url,github_login,default_repository,auto_main,is_active,created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function dbUpdateAccount(id, payload) {
  const { data, error } = await AUTH.from('mt_openhands_accounts')
    .update(payload)
    .eq('id', id)
    .select('id,label,slug,owner_id,base_url,github_login,default_repository,auto_main,is_active,created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function dbSetSecret(name, secret) {
  const { error } = await AUTH.rpc('mt_set_secret', { p_name: name, p_secret: secret });
  if (error) throw error;
}

export async function dbCreateUser({ email, password, full_name, role }) {
  const { data, error } = await AUTH.functions.invoke('admin-create-user', {
    body: { email, password, full_name, role },
  });
  if (error) {
    let message = error.message;
    let status = error.context?.status;
    try {
      const body = await error.context?.json?.();
      if (body?.error) message = body.error;
    } catch {
      // La respuesta no era JSON.
    }
    const wrapped = new Error(message);
    wrapped.status = status;
    throw wrapped;
  }
  if (data?.error) throw new Error(data.error);
  return data?.user ?? null;
}

export async function dbLoadMirrorHistory(accountId) {
  const { data, error } = await AUTH.from('mt_conversations')
    .select('id,oh_conversation_id,title,execution_status,selected_repository,updated_at,created_at')
    .eq('account_id', accountId)
    .order('updated_at', { ascending: false })
    .limit(40);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.oh_conversation_id,
    mirrorId: row.id,
    title: row.title,
    execution_status: row.execution_status,
    selected_repository: row.selected_repository,
    updated_at: row.updated_at,
    created_at: row.created_at,
  }));
}

export async function dbLoadMirrorMessages(conversationId) {
  const { data, error } = await AUTH.from('mt_messages')
    .select('role,body,created_at,oh_event_id')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function dbUpsertConversation(payload) {
  const { data, error } = await AUTH.from('mt_conversations')
    .upsert(payload, { onConflict: 'account_id,oh_conversation_id' })
    .select('id')
    .single();
  if (error) throw error;
  return data;
}

export async function dbUpsertConversations(rows) {
  if (!rows.length) return;
  const { error } = await AUTH.from('mt_conversations')
    .upsert(rows, { onConflict: 'account_id,oh_conversation_id' });
  if (error) throw error;
}

export async function dbUpsertMessages(rows) {
  if (!rows.length) return;
  const { error } = await AUTH.from('mt_messages')
    .upsert(rows, { onConflict: 'conversation_id,oh_event_id' });
  if (error) throw error;
}

export function createKeyLoader(account) {
  let cached = null;
  return async ({ refresh = false } = {}) => {
    if (!cached || refresh) {
      const { data, error } = await AUTH.rpc('mt_account_key', { p_account_id: account.id });
      if (error) throw error;
      if (!data) throw new Error('La cuenta no tiene clave de OpenHands configurada.');
      cached = data;
    }
    return cached;
  };
}

export class OhClient {
  constructor(account, getKey) {
    this.account = account;
    this.getKey = getKey;
    this.base = (account.base_url || DEFAULT_OH_BASE).replace(/\/$/, '');
  }

  async request(path, { method = 'GET', body } = {}) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const key = await this.getKey({ refresh: attempt > 0 });
      const response = await fetch(`${this.base}${path}`, {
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

      if (response.status === 401 && attempt === 0) continue;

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

  usersMe() {
    return this.request('/api/v1/users/me');
  }

  gitInfo() {
    return this.request('/api/v1/users/git-info');
  }

  gitRepositories() {
    return this.request('/api/v1/git/repositories/search?provider=github&limit=100');
  }

  searchConversations() {
    return this.request('/api/v1/app-conversations/search?limit=20');
  }

  startConversation(body) {
    return this.request('/api/v1/app-conversations', { method: 'POST', body });
  }

  startTask(id) {
    return this.request(`/api/v1/app-conversations/start-tasks?ids=${id}`);
  }

  getConversation(id) {
    return this.request(`/api/v1/app-conversations?ids=${id}`);
  }

  searchEvents(id) {
    return this.request(`/api/v1/conversation/${id}/events/search?limit=100`);
  }

  sendMessage(id, text) {
    return this.request(`/api/v1/app-conversations/${id}/send-message`, {
      method: 'POST',
      body: { role: 'user', content: [{ type: 'text', text }], run: true },
    });
  }
}

export function showFatal(title, message, { href = 'index.html', label = 'Volver al chat' } = {}) {
  document.body.innerHTML = `
    <div class="page-center">
      <div class="card fatal-card">
        <div class="auth-brand">MenutechIA</div>
        <h1>${escapeHtml(title)}</h1>
        <p class="muted">${escapeHtml(message)}</p>
        <a class="btn btn-primary" href="${escapeHtml(href)}">${escapeHtml(label)}</a>
      </div>
    </div>`;
}
