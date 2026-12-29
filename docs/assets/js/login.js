import {
  AUTH,
  friendlyError,
  getAuthContext,
  getSession,
  isMonitor,
  isSuperadmin,
  loadAccounts,
  signIn,
} from './core.js';

const nextPage = (() => {
  const next = new URLSearchParams(location.search).get('next');
  return next === 'configuracion.html' ? next : 'index.html';
})();

const nodes = {
  form: document.getElementById('login-form'),
  email: document.getElementById('login-email'),
  password: document.getElementById('login-password'),
  submit: document.getElementById('login-submit'),
  error: document.getElementById('login-error'),
};

function showError(message) {
  nodes.error.textContent = message;
  nodes.error.classList.remove('hidden');
}

function clearError() {
  nodes.error.textContent = '';
  nodes.error.classList.add('hidden');
}

function setBusy(busy) {
  nodes.submit.disabled = busy;
  nodes.submit.textContent = busy ? 'Entrando…' : 'Entrar';
  nodes.email.disabled = busy;
  nodes.password.disabled = busy;
}

async function destinationFor(ctx) {
  if (isMonitor(ctx.profile)) return 'objetivos.html';
  if (!isSuperadmin(ctx.profile)) return nextPage;
  try {
    const accounts = await loadAccounts();
    const hasOwn = accounts.some((account) => account.owner_id === ctx.profile.id);
    return hasOwn ? nextPage : 'configuracion.html';
  } catch {
    return nextPage;
  }
}

async function boot() {
  if (!AUTH) {
    showError('Falta configurar la conexión interna.');
    nodes.submit.disabled = true;
    return;
  }

  try {
    const session = await getSession();
    if (session) {
      const ctx = await getAuthContext();
      if (ctx) {
        location.replace(await destinationFor(ctx));
        return;
      }
    }
  } catch (error) {
    showError(friendlyError(error, 'No se pudo comprobar la sesión.'));
  }
}

nodes.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearError();
  setBusy(true);
  try {
    await signIn(nodes.email.value.trim(), nodes.password.value);
    const ctx = await getAuthContext();
    if (!ctx) throw new Error('No se pudo abrir la sesión.');
    location.replace(await destinationFor(ctx));
  } catch (error) {
    showError(friendlyError(error, 'No se pudo entrar.'));
    nodes.password.value = '';
    nodes.password.focus();
  } finally {
    setBusy(false);
  }
});

boot();
