import { getSession, login } from './auth.js';
import { applyBranding, isConfigured, supabaseUrl } from './runtime.js';

applyBranding();

const form = document.getElementById('login-form');
const errorBox = document.getElementById('login-error');
const submit = document.getElementById('login-submit');
const apiInput = document.getElementById('api-base');
const providerNote = document.getElementById('provider-note');

apiInput.value = supabaseUrl() || '';
providerNote.textContent = isConfigured()
  ? 'Autenticación gestionada por Supabase.'
  : 'Configura docs/assets/js/env.js con tu URL y anon key de Supabase.';

if (!isConfigured()) {
  errorBox.textContent =
    'Falta configurar docs/assets/js/env.js con la URL y la anon key del proyecto Supabase.';
  errorBox.classList.add('visible');
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.classList.add('visible');
}

function destination() {
  const params = new URLSearchParams(window.location.search);
  return params.get('next') === 'admin' ? 'admin.html' : 'chat.html';
}

async function boot() {
  if (getSession()) {
    window.location.href = destination();
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.classList.remove('visible');
  submit.disabled = true;
  submit.textContent = 'Entrando…';
  try {
    await login(
      document.getElementById('email').value.trim(),
      document.getElementById('password').value,
    );
    const { api } = await import('./api.js');
    const me = await api('/api/auth/me');
    window.location.href =
      me.user.role === 'admin' &&
      new URLSearchParams(window.location.search).get('next') !== 'chat'
        ? 'admin.html'
        : destination();
  } catch (err) {
    showError(
      err.code === 'invalid_credentials' || err.status === 401
        ? 'Correo o contraseña incorrectos.'
        : err.message || 'No se pudo iniciar sesión.',
    );
    submit.disabled = false;
    submit.textContent = 'Entrar';
  }
});

boot();
