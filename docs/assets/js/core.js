import { confirmAction, el, escapeHtml, relativeTime, statusLabel, stripEmoji, toast } from './util.js';

export { confirmAction, el, escapeHtml, relativeTime, statusLabel, stripEmoji, toast };

export const CONFIG = window.MENUTECH_CONFIG ?? {};
export const DEFAULT_OH_BASE = CONFIG.openhandsUrl || 'https://app.all-hands.dev';
export const SYNC_DELAY = 1200;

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

export function roleOf(profile) {
  return String(profile?.role ?? 'dev').trim().toLowerCase();
}

export function isSuperadmin(profile) {
  return roleOf(profile) === 'superadmin';
}

export function isAdmin(profile) {
  return roleOf(profile) === 'admin';
}

export function isMonitor(profile) {
  return roleOf(profile) === 'monitor';
}

export function isActive(profile) {
  return profile?.is_active !== false;
}

export function canUseRestaurants(profile) {
  if (!profile) return false;
  return isSuperadmin(profile) || (isActive(profile) && profile.can_restaurants === true);
}

// Igual que mt_can_use_account: el superadmin puede usar todas; un dev solo la
// suya. Admin y monitor nunca usan cuentas.
export function canUseAccount(account, profile) {
  if (!account || !profile) return false;
  if (isSuperadmin(profile)) return true;
  return isActive(profile) && roleOf(profile) === 'dev' && account.owner_id === profile.id;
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

export function cleanAssistantText(value) {
  return String(value ?? '').replace(/\bOpenHands(?:\s+Cloud)?\b/gi, 'el asistente');
}

export function cleanBrandText(value) {
  return cleanAssistantText(value)
    .replace(/\bGitHub\b/gi, 'la cuenta de repositorios')
    .replace(/\bSupabase\b/gi, 'el servicio')
    .replace(/\bCloudinary\b/gi, 'el almacenamiento de archivos');
}

export function storageConfigured() {
  const storage = CONFIG.cloudinary ?? {};
  return Boolean(storage.cloudName && storage.uploadPreset);
}

export function storageFolder() {
  return String(CONFIG.cloudinary?.folder || 'menutech/modelos').replace(/^\/+|\/+$/g, '');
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
    return 'La gestión de usuarios no está disponible en este momento.';
  }
  if (/desconectad/i.test(message)) {
    return 'Tu cuenta está desconectada. Habla con quien administra.';
  }
  if (/reasigna sus cuentas/i.test(message)) {
    return 'Reasigna sus cuentas antes de eliminar este usuario.';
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
  if (/cloudinary|upload preset|unsigned|preset|resource type|cloud_name|cloud name|signature|signed/i.test(message)) {
    return 'No se pudo subir el modelo. Revisa la configuración del almacenamiento de archivos.';
  }
  if (/too large|payload|413|entity too large/i.test(message)) {
    return 'El modelo es demasiado grande. Reduce las texturas o divide el archivo.';
  }
  if (/row-level security|permission denied/i.test(message)) {
    console.error(
      '[menutech] la base rechazó la operación:',
      {
        scope: error?.menutechScope,
        code: error?.code,
        message: error?.message,
        details: error?.details,
        hint: error?.hint,
      },
      error,
    );
    if (error?.menutechScope === 'secret') {
      return 'No se pudo guardar la clave: la base rechazó el acceso al almacén de claves.';
    }
    if (error?.menutechScope === 'account') {
      return 'La base rechazó el cambio en la tarjeta de la cuenta.';
    }
    return 'No tienes permiso para esta acción.';
  }
  if (/sandbox is paused|sandbox.*paused/i.test(message)) {
    return 'La conversación estaba en pausa y no se pudo reanudar. Inicia una conversación nueva.';
  }
  if (/cannot be resumed|resume.*sandbox|sandbox.*resume|sandbox.*error/i.test(message)) {
    return 'No se pudo reanudar esta conversación. Inicia una conversación nueva.';
  }
  if (/archived|sandbox.*(missing|not found)/i.test(message)) {
    return 'Esta conversación ya no tiene un entorno activo. Inicia una conversación nueva.';
  }
  if (/agent error|internal server error|bad gateway|service unavailable/i.test(message)) {
    return 'El asistente no pudo completar la tarea. Revisa el saldo de la cuenta y su conexión.';
  }
  if (/relation .* does not exist|could not find the table|schema cache/i.test(message)) {
    return 'Falta preparar la base de datos. Revisa la configuración interna.';
  }
  if (/function .* does not exist|could not find the function/i.test(message)) {
    return 'Falta preparar la base de datos. Revisa la configuración interna.';
  }
  if (/api key|unauthorized|401/i.test(message)) {
    return 'La clave de la cuenta no es válida o ha caducado.';
  }
  if (/quota|credit|billing|limit/i.test(message)) {
    return 'La cuenta no tiene saldo o alcanzó su límite.';
  }
  if (/draco|basisu|ktx/i.test(message)) {
    return 'El modelo no se pudo reprocesar. Se sube tal cual, sin recomprimir.';
  }
  if (/gltf|glb|texture|mesh|buffer/i.test(message)) {
    return 'No se pudo preparar el modelo. Comprueba que el .gltf incluya su .bin y sus texturas.';
  }
  return cleanBrandText(error?.message ?? fallback);
}

export function friendlyAgentError(event) {
  const detail = String(event?.detail ?? event?.error ?? event?.message ?? '').toLowerCase();
  if (/credit|quota|billing|limit|payment/i.test(detail)) {
    return 'La cuenta no tiene saldo o alcanzó su límite.';
  }
  if (/permission|forbidden|403|read-only|read only|write access/i.test(detail)) {
    return 'La conexión de repositorios de esta cuenta no tiene permiso de escritura. Vuelve a autorizarla con acceso de escritura al repositorio.';
  }
  if (/branch|protected|push/i.test(detail)) {
    return 'No se pudo publicar en la rama principal. Prueba con una propuesta de cambios.';
  }
  if (/github|repository|repo|404/i.test(detail)) {
    return 'Revisa la conexión de la cuenta de repositorios y sus permisos.';
  }
  if (/api key|unauthorized|401/i.test(detail)) {
    return 'La clave de la cuenta no es válida o ha caducado.';
  }
  return 'El asistente no pudo completar la tarea. Revisa el saldo de la cuenta y su conexión, y vuelve a intentarlo.';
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
  return cleanAssistantText(text);
}

function activityFileName(path) {
  const value = String(path ?? '').trim().replace(/[\\/]+$/, '');
  if (!value) return '';
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts.pop() ?? '';
}

function activityText(value) {
  const text = cleanAgentText(value).replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > 240 ? `${text.slice(0, 237).trimEnd()}…` : text;
}

// Resume un ActionEvent para la traza en vivo del chat: qué está haciendo y,
// cuando el modelo lo entrega, su razonamiento. Nunca devuelve salidas de
// terminal, comandos ni rutas absolutas.
export function agentActivity(event) {
  if (!event || (event.kind ?? event.type) !== 'ActionEvent') return null;
  const action = event.action ?? {};
  const actionKind = String(action.kind ?? '');
  const tool = String(event.tool_name ?? '');
  const file = activityFileName(action.path ?? action.file_path ?? event.path);
  let label = 'Trabajando en el proyecto';

  if (/FileEditorAction|PlanningFileEditorAction/.test(actionKind) || /file_editor|edit/i.test(tool)) {
    const command = String(action.command ?? '');
    if (command === 'view') label = file ? `Revisando ${file}` : 'Revisando el proyecto';
    else if (command === 'create') label = file ? `Creando ${file}` : 'Creando un archivo';
    else label = file ? `Editando ${file}` : 'Editando un archivo';
  } else if (/EditAction/.test(actionKind)) {
    label = file ? `Editando ${file}` : 'Editando un archivo';
  } else if (/WriteFileAction/.test(actionKind)) {
    label = file ? `Escribiendo ${file}` : 'Escribiendo un archivo';
  } else if (/ReadFileAction/.test(actionKind)) {
    label = file ? `Leyendo ${file}` : 'Leyendo el proyecto';
  } else if (/ListDirectoryAction/.test(actionKind)) {
    label = 'Explorando el proyecto';
  } else if (/GlobAction|GrepAction/.test(actionKind)) {
    label = 'Buscando en el proyecto';
  } else if (/TerminalAction/.test(actionKind)) {
    label = 'Ejecutando una comprobación';
  } else if (/ThinkAction/.test(actionKind)) {
    label = 'Pensando';
  } else if (/TaskTrackerAction/.test(actionKind)) {
    label = 'Organizando el trabajo';
  } else if (/InvokeSkillAction/.test(actionKind)) {
    label = 'Consultando una guía';
  } else if (/ApplyPatchAction/.test(actionKind)) {
    label = 'Aplicando cambios';
  } else if (/FinishAction/.test(actionKind)) {
    label = 'Terminando';
  } else if (/DelegateAction|StartChildConversationAction/.test(actionKind)) {
    label = 'Delegando una tarea';
  } else if (/Browser/.test(actionKind)) {
    label = 'Revisando en el navegador';
  } else if (/AskUser/.test(actionKind)) {
    label = 'Esperando tu respuesta';
  }

  let thought = '';
  if (Array.isArray(event.thought)) {
    thought = event.thought.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join(' ');
  } else if (typeof event.thought === 'string') {
    thought = event.thought;
  }
  if (!thought && event.reasoning_content) thought = String(event.reasoning_content);
  thought = activityText(thought);
  if (thought === label) thought = '';

  return { id: event.id ?? '', label, thought, timestamp: event.timestamp };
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
  if (!AUTH) throw new Error('Falta configurar la conexión interna.');
  const { data, error } = await AUTH.auth.getSession();
  if (error) throw error;
  return data.session ?? null;
}

const PROFILE_COLUMNS = 'id,email,display_name,role,is_active,can_restaurants,created_at';
const PROFILE_COLUMNS_LEGACY = 'id,email,display_name,role,is_active,created_at';

function missingProfileColumn(error) {
  return /can_restaurants|column .* does not exist|schema cache/i.test(String(error?.message ?? ''));
}

export async function ensureProfile(user) {
  let { data, error } = await AUTH.from('mt_profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle();
  if (error && missingProfileColumn(error)) {
    ({ data, error } = await AUTH.from('mt_profiles')
      .select(PROFILE_COLUMNS_LEGACY)
      .eq('id', user.id)
      .maybeSingle());
    if (data) data = { ...data, can_restaurants: false };
  }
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
    .select(PROFILE_COLUMNS_LEGACY)
    .single();
  if (insertError) throw insertError;
  return { ...created, can_restaurants: false };
}

export async function getAuthContext() {
  const session = await getSession();
  if (!session) return null;
  const profile = await ensureProfile(session.user);
  if (profile.is_active === false) {
    await signOut();
    throw new Error('Tu cuenta está desconectada. Habla con quien administra.');
  }
  return { session, user: session.user, profile };
}

export async function signIn(email, password) {
  if (!AUTH) throw new Error('Falta configurar la conexión interna.');
  const { data, error } = await AUTH.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function logActivity(kind, detail = null) {
  if (!AUTH) return null;
  try {
    const session = await getSession();
    if (!session?.user?.id) return null;
    const { error } = await AUTH.from('mt_activity').insert({
      profile_id: session.user.id,
      kind,
      detail,
    });
    return error ? null : true;
  } catch {
    return null;
  }
}

export async function signOut() {
  if (!AUTH) return;
  await logActivity('salida', 'Cerró sesión');
  await AUTH.auth.signOut();
}

export async function loadProfiles() {
  let { data, error } = await AUTH.from('mt_profiles')
    .select(PROFILE_COLUMNS)
    .order('created_at', { ascending: true });
  if (error && missingProfileColumn(error)) {
    ({ data, error } = await AUTH.from('mt_profiles')
      .select(PROFILE_COLUMNS_LEGACY)
      .order('created_at', { ascending: true }));
    data = (data ?? []).map((profile) => ({ ...profile, can_restaurants: false }));
  }
  if (error) throw error;
  return data ?? [];
}

const ACCOUNT_COLUMNS =
  'id,label,slug,owner_id,base_url,github_login,default_repository,git_provider_id,auto_main,is_active,vault_secret_name,created_at';
const ACCOUNT_COLUMNS_LEGACY =
  'id,label,slug,owner_id,base_url,github_login,default_repository,auto_main,is_active,vault_secret_name,created_at';

export async function loadAccounts() {
  let { data, error } = await AUTH.from('mt_openhands_accounts')
    .select(ACCOUNT_COLUMNS)
    .order('created_at', { ascending: true });
  if (error && /git_provider_id|column .* does not exist|schema cache/i.test(String(error.message ?? ''))) {
    ({ data, error } = await AUTH.from('mt_openhands_accounts')
      .select(ACCOUNT_COLUMNS_LEGACY)
      .order('created_at', { ascending: true }));
    data = (data ?? []).map((account) => ({ ...account, git_provider_id: null }));
  }
  if (error) throw error;
  return data ?? [];
}

function tagScope(error, scope) {
  if (error && typeof error === 'object') error.menutechScope = scope;
  return error;
}

const ACCOUNT_DEFAULTS = {
  base_url: 'https://app.all-hands.dev',
  github_login: null,
  default_repository: null,
  auto_main: false,
  is_active: true,
};

// Sin RETURNING: la política de lectura no ve todavía la fila recién creada y
// Postgres rechazaría el insert como violación de seguridad.
export async function dbCreateAccount(payload) {
  const insert = { ...ACCOUNT_DEFAULTS, ...payload };
  insert.id = insert.id ?? crypto.randomUUID();
  const { error } = await AUTH.from('mt_openhands_accounts').insert(insert);
  if (error) throw tagScope(error, 'account');
  return { ...insert, created_at: new Date().toISOString() };
}

export async function dbUpdateAccount(id, payload) {
  const { error } = await AUTH.from('mt_openhands_accounts').update(payload).eq('id', id);
  if (error) throw tagScope(error, 'account');
  return payload;
}

export async function dbDeleteAccount(id) {
  const { error } = await AUTH.from('mt_openhands_accounts').delete().eq('id', id);
  if (error) throw tagScope(error, 'account');
}

export async function dbSetSecret(name, secret) {
  const { error } = await AUTH.rpc('mt_set_secret', { p_name: name, p_secret: secret });
  if (error) throw tagScope(error, 'secret');
}

export async function dbIsSuperadmin() {
  const { data, error } = await AUTH.rpc('mt_is_superadmin');
  if (error) throw error;
  return Boolean(data);
}

export async function dbDiagnose() {
  const { data, error } = await AUTH.rpc('mt_diagnose');
  if (error) throw error;
  return data ?? null;
}

async function invokeFunction(name, body) {
  const { data, error } = await AUTH.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    const status = error.context?.status;
    try {
      const payload = await error.context?.json?.();
      if (payload?.error) message = payload.error;
    } catch {
      // La respuesta no era JSON.
    }
    const wrapped = new Error(message);
    wrapped.status = status;
    throw wrapped;
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

function isMissingFunction(error) {
  const message = String(error?.message ?? '').toLowerCase();
  return /failed to send a request to the edge function|function .*not found|no such function|could not find the function/.test(
    message,
  );
}

export async function dbCreateUser({ email, password, full_name, role = 'dev' }) {
  try {
    const data = await invokeFunction('manage-users', {
      action: 'create',
      email,
      password,
      full_name,
      role,
    });
    return data?.user ?? null;
  } catch (error) {
    if (!isMissingFunction(error)) throw error;
    const data = await invokeFunction('create-user', { email, password, full_name });
    const user = data?.user ?? null;
    if (user?.id && role !== 'dev') await dbUpdateProfile(user.id, { role });
    return user;
  }
}

export async function dbManageUser(action, payload) {
  return invokeFunction('manage-users', { action, ...payload });
}

export async function dbUpdateUserAccount(userId, { full_name, email, password }) {
  try {
    return await dbManageUser('update', { user_id: userId, full_name, email, password });
  } catch (error) {
    if (!isMissingFunction(error) || email || password) throw error;
    return dbUpdateProfile(userId, { display_name: full_name });
  }
}

export async function dbSetUserActive(userId, active) {
  try {
    await dbManageUser(active ? 'reconnect' : 'disconnect', { user_id: userId });
  } catch (error) {
    if (!isMissingFunction(error)) throw error;
    await dbUpdateProfile(userId, { is_active: active });
  }
}

export async function dbDeleteUser(userId) {
  await dbManageUser('delete', { user_id: userId });
}

export async function dbUpdateProfile(id, payload) {
  const { data, error } = await AUTH.from('mt_profiles')
    .update(payload)
    .eq('id', id)
    .select('id,email,display_name,role,is_active,created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function dbDeleteMirrorConversation(accountId, ohConversationId) {
  const { error } = await AUTH.from('mt_conversations')
    .delete()
    .eq('account_id', accountId)
    .eq('oh_conversation_id', ohConversationId);
  if (error) throw error;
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

export async function loadObjectives() {
  const columns = 'id,title,status,created_by,source_idea_id,repository_url,created_at,updated_at,completed_at';
  let { data, error } = await AUTH.from('mt_objectives')
    .select(columns)
    .order('created_at', { ascending: false });
  if (error && /repository_url|column .* does not exist|schema cache/i.test(error.message)) {
    const fallback = await AUTH.from('mt_objectives')
      .select('id,title,status,created_by,source_idea_id,created_at,updated_at,completed_at')
      .order('created_at', { ascending: false });
    data = (fallback.data ?? []).map((objective) => ({ ...objective, repository_url: null }));
    error = fallback.error;
  }
  if (error) throw error;
  return data ?? [];
}

export async function loadObjectiveAssignees() {
  const { data, error } = await AUTH.from('mt_objective_assignees')
    .select('objective_id,profile_id,status,submitted_at,reviewed_at,reviewed_by,updated_at');
  if (error) throw error;
  return data ?? [];
}

export async function loadObjectiveEvents(limit = 300) {
  const { data, error } = await AUTH.from('mt_objective_events')
    .select('id,objective_id,profile_id,assignee_id,kind,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export async function loadActivity(limit = 300) {
  const { data, error } = await AUTH.from('mt_activity')
    .select('id,profile_id,kind,detail,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (/does not exist|schema cache/i.test(error.message)) return [];
    throw error;
  }
  return data ?? [];
}

export async function loadIdeas() {
  const { data, error } = await AUTH.from('mt_ideas')
    .select('id,author_id,body,status,objective_id,created_at,updated_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function loadRestaurants() {
  const { data, error } = await AUTH.rpc('mt_restaurants_list');
  if (error) throw error;
  return data ?? [];
}

export async function saveRestaurants(items, deleted = []) {
  const { error } = await AUTH.rpc('mt_restaurants_save', {
    p_items: items,
    p_deleted: deleted,
  });
  if (error) throw error;
}

const MODEL_COLUMNS =
  'id,name,gltf_high_url,gltf_medium_url,gltf_low_url,poster_url,size_high,size_medium,size_low,is_active,created_at';

export async function loadModels() {
  const { data, error } = await AUTH.from('mt_models')
    .select(MODEL_COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function loadActiveModel() {
  const { data, error } = await AUTH.from('mt_models')
    .select(MODEL_COLUMNS)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export async function dbCreateModel(payload) {
  const created_by = (await getSession())?.user?.id ?? null;
  const { data, error } = await AUTH.from('mt_models')
    .insert({ ...payload, created_by })
    .select(MODEL_COLUMNS)
    .single();
  if (error) throw error;
  return data;
}

export async function dbActivateModel(id) {
  const { error } = await AUTH.rpc('mt_activate_model', { p_id: id });
  if (error) throw error;
}

export async function dbSetModelPoster(id, posterUrl) {
  const { error } = await AUTH.from('mt_models')
    .update({ poster_url: posterUrl })
    .eq('id', id);
  if (error) throw error;
}

export async function dbDeleteModel(id) {
  const { error } = await AUTH.from('mt_models').delete().eq('id', id);
  if (error) throw error;
}

// Borra del almacenamiento los archivos de un modelo. La firma la hace la Edge
// Function `delete-asset`; si no está desplegada, solo se borra la ficha.
export async function deleteModelAssets(urls) {
  const list = [...new Set((urls ?? []).filter(Boolean))];
  if (!list.length) return false;
  const base = String(CONFIG.supabaseUrl || '').replace(/\/+$/, '');
  const session = await getSession().catch(() => null);
  if (!base || !session?.access_token) return false;
  let response;
  try {
    response = await fetch(`${base}/functions/v1/delete-asset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: CONFIG.supabaseAnonKey,
      },
      body: JSON.stringify({ urls: list }),
    });
  } catch {
    return false;
  }
  if (response.status === 404 || !response.ok) return false;
  const result = await response.json().catch(() => null);
  return Boolean(result) && result.failed === 0;
}

export async function dbCreateObjective({ title, assignees, repositoryUrl = null, ideaId = null }) {
  let { data, error } = await AUTH.rpc('mt_create_objective', {
    p_title: title,
    p_assignees: assignees,
    p_idea_id: ideaId,
    p_repository_url: repositoryUrl,
  });
  if (error && /could not find the function|function .* does not exist|schema cache/i.test(error.message)) {
    const fallback = await AUTH.rpc('mt_create_objective', {
      p_title: title,
      p_assignees: assignees,
      p_idea_id: ideaId,
    });
    data = fallback.data;
    error = fallback.error;
    if (!error && repositoryUrl) {
      try {
        await AUTH.from('mt_objectives').update({ repository_url: repositoryUrl }).eq('id', data);
      } catch {
        // La migración 006 todavía no está aplicada.
      }
    }
  }
  if (error) throw error;
  return data;
}

export async function dbSetAssigneeStatus(objectiveId, profileId, status) {
  const { error } = await AUTH.from('mt_objective_assignees')
    .update({ status })
    .eq('objective_id', objectiveId)
    .eq('profile_id', profileId);
  if (error) throw error;
}

export async function dbDeleteObjective(id) {
  const { error } = await AUTH.from('mt_objectives').delete().eq('id', id);
  if (error) throw error;
}

export async function dbCreateIdea(body, authorId = null) {
  const id = authorId ?? (await getSession())?.user?.id;
  const { data, error } = await AUTH.from('mt_ideas')
    .insert({ author_id: id, body })
    .select('id,author_id,body,status,objective_id,created_at,updated_at')
    .single();
  if (error) throw error;
  return data;
}

export async function dbDiscardIdea(id) {
  const { error } = await AUTH.from('mt_ideas')
    .update({ status: 'descartada', updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function dbDeleteIdea(id) {
  const { error } = await AUTH.from('mt_ideas').delete().eq('id', id);
  if (error) throw error;
}

export function createKeyLoader(account) {
  let cached = null;
  let pending = null;
  return async ({ refresh = false } = {}) => {
    if (cached && !refresh) return cached;
    if (!pending || refresh) {
      pending = (async () => {
        const { data, error } = await AUTH.rpc('mt_account_key', { p_account_id: account.id });
        if (error) throw error;
        if (!data) throw new Error('La cuenta no tiene una clave configurada.');
        cached = data;
        return data;
      })();
    }
    try {
      return await pending;
    } catch (error) {
      pending = null;
      throw error;
    }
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
          response.status === 401 ? 'La clave de la cuenta no es válida o ha caducado.' : cleanBrandText(message),
        );
        error.status = response.status;
        throw error;
      }
      return data;
    }
    throw new Error('La clave de la cuenta no es válida o ha caducado.');
  }

  usersMe() {
    return this.request('/api/v1/users/me');
  }

  gitInfo() {
    return this.request('/api/v1/users/git-info');
  }

  gitProviders() {
    return this.request('/oauth/git-providers');
  }

  checkGitProvider(id) {
    return this.request(`/oauth/git-providers/${encodeURIComponent(id)}/check`, { method: 'POST' });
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

  searchEvents(id, { since = null, limit = 100 } = {}) {
    const params = new URLSearchParams({
      limit: String(limit),
      exclude_full_state: 'true',
      sort_order: 'TIMESTAMP_DESC',
    });
    if (since) params.set('timestamp__gte', since);
    return this.request(`/api/v1/conversation/${id}/events/search?${params}`);
  }

  sendMessage(id, text) {
    return this.request(`/api/v1/app-conversations/${id}/send-message`, {
      method: 'POST',
      body: { role: 'user', content: [{ type: 'text', text }], run: true },
    });
  }

  resumeSandbox(id) {
    return this.request(`/api/v1/sandboxes/${encodeURIComponent(id)}/resume`, { method: 'POST' });
  }

  deleteConversation(id) {
    return this.request(`/api/v1/app-conversations/${id}`, { method: 'DELETE' });
  }

  gitRepositoryDetails(repository, provider = 'github') {
    const params = new URLSearchParams({ provider, repository });
    return this.request(`/api/v1/git/repositories/details?${params}`);
  }
}
