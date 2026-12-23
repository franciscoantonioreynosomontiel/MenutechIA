import { ensureSession, refreshSession, clearSession, getSession } from './auth.js';
import { supabaseUrl, supabaseAnonKey, functionsBase } from './runtime.js';

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/* ------------------------------ REST --------------------------------- */
async function rest(path, { method = 'GET', body, prefer, retry = true } = {}) {
  let session;
  try {
    session = await ensureSession();
  } catch {
    clearSession();
    window.location.href = 'index.html';
    throw new ApiError('Sesión caducada', 401, 'session_expired');
  }

  const response = await fetch(`${supabaseUrl()}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: supabaseAnonKey(),
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 401 && retry) {
    try {
      await refreshSession();
      return rest(path, { method, body, prefer, retry: false });
    } catch {
      clearSession();
      window.location.href = 'index.html';
      throw new ApiError('Sesión caducada', 401, 'session_expired');
    }
  }

  if (response.status === 204) return null;
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(
      data?.message ?? `Error ${response.status}`,
      response.status,
      data?.code,
    );
  }
  return data;
}

/* --------------------------- Edge Function --------------------------- */
async function callFunction(path, { method = 'GET', body } = {}) {
  let session;
  try {
    session = await ensureSession();
  } catch {
    clearSession();
    window.location.href = 'index.html';
    throw new ApiError('Sesión caducada', 401, 'session_expired');
  }
  const response = await fetch(`${functionsBase()}/api${path.replace(/^\/api/, '')}`, {
    method,
    headers: {
      apikey: supabaseAnonKey(),
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(
      data?.error?.message ?? `Error ${response.status}`,
      response.status,
      data?.error?.code,
    );
  }
  return data;
}

/* -------------------------- serialización ---------------------------- */
export function conversationFromRow(row) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    statusDetail: row.status_detail,
    branchName: row.branch_name,
    repositoryId: row.repository_id,
    repositoryFullName: row.repositories?.full_name ?? null,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function eventFromRow(row) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    kind: row.kind,
    role: row.role,
    toolName: row.tool_name,
    content: row.content,
    status: row.status,
    payload: row.payload ?? {},
    createdAt: row.created_at,
  };
}

function pullRequestFromRow(row) {
  return {
    id: row.id,
    number: row.github_pr_number,
    title: row.title,
    status: row.status,
    url: row.github_pr_url,
    summary: row.summary,
    branchName: row.branch_name,
    baseBranch: row.base_branch,
    filesChanged: row.files_changed ?? [],
    additions: row.additions,
    deletions: row.deletions,
    repositoryFullName: row.repositories?.full_name ?? '',
    pagesUrl: row.repositories?.pages_url ?? null,
    createdAt: row.created_at,
    mergedAt: row.merged_at,
  };
}

async function readSettings() {
  const rows = await rest('platform_settings?select=key,value');
  const map = Object.fromEntries((rows ?? []).map((row) => [row.key, row.value]));
  return {
    platformName: map.platform_name ?? 'MenutechIA',
    accent: map.platform_accent ?? '#6d5efc',
    logoUrl: map.platform_logo_url ?? '',
    llmProvider: map.llm_provider ?? 'openai',
    llmModel: map.llm_model ?? '',
  };
}

/* ----------------------------- router -------------------------------- */
export async function api(path, { method = 'GET', body, retry = true } = {}) {
  const session = await ensureSession();

  if (path === '/api/auth/me' && method === 'GET') {
    const [profiles, assignments] = await Promise.all([
      rest(`profiles?select=*&id=eq.${session.user.id}`),
      rest(
        `developer_assignments?select=repository_id,created_at,repositories(id,full_name,owner,name,default_branch,pages_url,pages_status,html_url,github_connections(account_login))&developer_id=eq.${session.user.id}&active=eq.true`,
      ),
    ]);
    const profile = profiles?.[0];
    if (!profile) throw new ApiError('Tu usuario no tiene perfil en la plataforma', 403, 'no_profile');
    if (!profile.active) throw new ApiError('Tu usuario está desactivado', 403, 'inactive');

    rest(`profiles?id=eq.${profile.id}`, {
      method: 'PATCH',
      body: { last_seen_at: new Date().toISOString() },
      prefer: 'return=minimal',
    }).catch(() => {});

    const assignment = assignments?.[0];
    const repository = assignment?.repositories
      ? {
          id: assignment.repositories.id,
          fullName: assignment.repositories.full_name,
          owner: assignment.repositories.owner,
          name: assignment.repositories.name,
          defaultBranch: assignment.repositories.default_branch,
          pagesUrl: assignment.repositories.pages_url,
          pagesStatus: assignment.repositories.pages_status,
          htmlUrl: assignment.repositories.html_url,
          accountLogin: assignment.repositories.github_connections?.account_login,
        }
      : null;

    const rows = await rest(
      `conversations?select=*,repositories(full_name)&developer_id=eq.${profile.id}&order=updated_at.desc&limit=100`,
    );
    const settings = await readSettings().catch(() => null);

    return {
      user: {
        id: profile.id,
        email: profile.email,
        displayName: profile.display_name,
        role: profile.role,
        active: profile.active,
      },
      repository,
      conversations: (rows ?? []).map(conversationFromRow),
      settings,
    };
  }

  if (path === '/api/conversations' && method === 'GET') {
    const rows = await rest(
      `conversations?select=*,repositories(full_name)&developer_id=eq.${session.user.id}&order=updated_at.desc&limit=100`,
    );
    return { conversations: (rows ?? []).map(conversationFromRow) };
  }

  if (path === '/api/conversations' && method === 'POST') {
    const assignments = await rest(
      `developer_assignments?select=repository_id&developer_id=eq.${session.user.id}&active=eq.true`,
    );
    const assignment = assignments?.[0];
    if (!assignment) {
      throw new ApiError(
        'No tienes un repositorio asignado. Pide al administrador que te asigne uno.',
        400,
        'no_assignment',
      );
    }
    const rows = await rest('conversations?select=*,repositories(full_name)', {
      method: 'POST',
      body: {
        developer_id: session.user.id,
        repository_id: assignment.repository_id,
        title: 'Nueva conversación',
      },
      prefer: 'return=representation',
    });
    return { conversation: conversationFromRow(rows[0]) };
  }

  const events = path.match(/^\/api\/conversations\/([0-9a-f-]{36})\/events$/);
  if (events && method === 'GET') {
    const [rows, conversations] = await Promise.all([
      rest(`agent_events?select=*&conversation_id=eq.${events[1]}&order=id.asc&limit=500`),
      rest(`conversations?select=status&id=eq.${events[1]}`),
    ]);
    const running = ['queued', 'preparing', 'running'].includes(conversations?.[0]?.status);
    return { events: (rows ?? []).map(eventFromRow), running };
  }

  const remove = path.match(/^\/api\/conversations\/([0-9a-f-]{36})$/);
  if (remove && method === 'DELETE') {
    await rest(`conversations?id=eq.${remove[1]}`, { method: 'DELETE', prefer: 'return=minimal' });
    return null;
  }

  if (path.startsWith('/api/pull-requests') && method === 'GET') {
    if (path.includes('refresh=1')) {
      callFunction('/api/pull-requests/refresh', { method: 'POST' }).catch(() => {});
    }
    const rows = await rest(
      'pull_requests?select=*,repositories(full_name,pages_url)&order=created_at.desc&limit=100',
    );
    return { pullRequests: (rows ?? []).map(pullRequestFromRow) };
  }

  return callFunction(path, { method, body });
}

/* ----------------------------- realtime ------------------------------ */
let clientPromise;

async function realtimeClient() {
  if (!clientPromise) {
    clientPromise = import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm')
      .then(({ createClient }) =>
        createClient(supabaseUrl(), supabaseAnonKey(), {
          auth: { persistSession: false, autoRefreshToken: false },
          accessToken: async () => getSession()?.accessToken ?? null,
        }),
      )
      .catch((err) => {
        clientPromise = undefined;
        throw err;
      });
  }
  return clientPromise;
}

/**
 * Sustituye al WebSocket del backend: emite los mismos mensajes
 * ({type:'subscribed'|'event'|'conversation'|'error'}) usando Supabase Realtime.
 * Devuelve un objeto con la misma interfaz que usa chat.js (addEventListener,
 * send, close, readyState).
 */
export function openConversationStream(conversationId, { onOpen, onClose } = {}) {
  const listeners = { open: [], message: [], close: [] };

  function emit(type, payload) {
    for (const handler of listeners[type]) {
      try {
        handler({ data: JSON.stringify(payload) });
      } catch (err) {
        console.error(err);
      }
    }
  }

  const stream = {
    readyState: 0,
    channel: null,
    closed: false,
    addEventListener(type, handler) {
      listeners[type]?.push(handler);
    },
    send(raw) {
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      if (payload.type !== 'subscribe') return;
      rest(`conversations?select=*,repositories(full_name)&id=eq.${conversationId}`)
        .then((rows) => {
          const row = rows?.[0];
          emit('message', {
            type: 'subscribed',
            status: row?.status ?? 'idle',
            conversation: row ? conversationFromRow(row) : null,
          });
        })
        .catch(() => {});
    },
    close() {
      stream.closed = true;
      stream.readyState = 3;
      if (stream.channel) stream.channel.unsubscribe().catch(() => {});
      emit('close');
    },
  };

  realtimeClient()
    .then((client) => {
      if (stream.closed) return;
      const channel = client
        .channel(`conversation-${conversationId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'agent_events',
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => emit('message', { type: 'event', event: eventFromRow(payload.new) }),
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'conversations',
            filter: `id=eq.${conversationId}`,
          },
          (payload) =>
            emit('message', {
              type: 'conversation',
              conversation: conversationFromRow(payload.new),
            }),
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            stream.readyState = 1;
            onOpen?.();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            stream.readyState = 3;
            onClose?.();
          }
        });
      stream.channel = channel;
    })
    .catch(() => {
      stream.readyState = 3;
      onClose?.();
    });

  return stream;
}

export const currentSession = getSession;
