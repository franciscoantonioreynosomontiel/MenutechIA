import { supabaseUrl, supabaseAnonKey, isConfigured } from './runtime.js';

const SESSION_KEY = 'menutech.session';

export function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setSession(session) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  return session;
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function normalizeSession(payload) {
  const expiresIn = Number(payload.expires_in ?? 3600);
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    expiresAt: Date.now() + Math.max(expiresIn - 60, 30) * 1000,
    user: payload.user ?? null,
  };
}

async function tokenRequest(grantType, body) {
  if (!isConfigured()) {
    throw new Error('Configura docs/assets/js/env.js con tu URL y anon key de Supabase');
  }
  const response = await fetch(
    `${supabaseUrl()}/auth/v1/token?grant_type=${grantType}`,
    {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      data.error_description || data.msg || data.error || 'No se pudo iniciar sesión';
    const error = new Error(message);
    error.code =
      data.error === 'invalid_grant' || data.error === 'invalid_credentials'
        ? 'invalid_credentials'
        : data.error;
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function login(email, password) {
  const data = await tokenRequest('password', { email, password });
  return setSession(normalizeSession(data));
}

export async function refreshSession() {
  const session = getSession();
  if (!session?.refreshToken) throw new Error('Sesión caducada');
  try {
    const data = await tokenRequest('refresh_token', { refresh_token: session.refreshToken });
    return setSession(normalizeSession(data));
  } catch (err) {
    clearSession();
    throw err;
  }
}

export async function ensureSession() {
  let session = getSession();
  if (!session) throw new Error('not_authenticated');
  if (Date.now() > session.expiresAt) session = await refreshSession();
  return session;
}

export async function logout() {
  const session = getSession();
  if (session?.accessToken) {
    fetch(`${supabaseUrl()}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey(),
        Authorization: `Bearer ${session.accessToken}`,
      },
    }).catch(() => {});
  }
  clearSession();
  window.location.href = 'index.html';
}

export function requireRole(profile, role) {
  if (role === 'admin' && profile?.role !== 'admin') {
    window.location.href = 'chat.html';
    return false;
  }
  return true;
}
