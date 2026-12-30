import {
  CONFIG,
  escapeHtml,
  friendlyError,
  getAuthContext,
  isMonitor,
  isSuperadmin,
  loadAccounts,
  loadActiveModel,
  signOut,
  stripEmoji,
} from './core.js';

const FIRST_MESSAGE = 'Bienvenido al departamento de sistemas.';
const DEFAULT_EXTRA_MESSAGES = [
  'Soy el asistente de Menutech y puedo ayudarte a desarrollar cualquier idea.',
  'Cuéntame qué necesitas y lo revisamos juntos.',
  'Cuando quieras, pulsa Comenzar.',
];
const MODEL_CACHE_KEY = 'menutech.modelo.bienvenida.v2';
const MODEL_CACHE_TTL = 30 * 60 * 1000;
const DEFAULT_MODELS = ['assets/models/asistente.glb', 'assets/models/asistente.gltf'];

const nodes = {
  user: document.getElementById('welcome-user'),
  logout: document.getElementById('welcome-logout'),
  start: document.getElementById('welcome-start'),
  bubble: document.getElementById('welcome-bubble'),
  text: document.getElementById('welcome-bubble-text'),
  live: document.getElementById('welcome-live'),
  fallback: document.getElementById('welcome-fallback'),
  model: document.getElementById('welcome-model'),
};

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
let destination = 'login.html';

// ---------------------------------------------------------------------------
// Globos de texto
// ---------------------------------------------------------------------------
function welcomeMessages() {
  const configured = Array.isArray(CONFIG.welcome?.messages)
    ? CONFIG.welcome.messages
    : DEFAULT_EXTRA_MESSAGES;
  const extra = configured
    .map((message) => stripEmoji(String(message ?? '')))
    .filter((message) => message && message !== FIRST_MESSAGE);
  return [FIRST_MESSAGE, ...extra].slice(0, 6);
}

const messages = welcomeMessages();
let messageIndex = 0;
let typingTimer = null;
let advanceTimer = null;
let typingToken = 0;

function clearTimers() {
  clearTimeout(typingTimer);
  clearTimeout(advanceTimer);
  typingTimer = null;
  advanceTimer = null;
  typingToken += 1;
}

function showMessage(index, { instant = reduceMotion } = {}) {
  const message = messages[index];
  if (!message) return;
  nodes.live.textContent = message;
  nodes.bubble.classList.remove('is-switching');
  nodes.text.classList.toggle('is-typing', !instant);
  nodes.text.textContent = '';
  const token = ++typingToken;

  if (instant) {
    nodes.text.textContent = message;
    nodes.text.classList.remove('is-typing');
    scheduleNext(index);
    return;
  }

  let cursor = 0;
  const step = () => {
    if (token !== typingToken) return;
    cursor += 1;
    nodes.text.textContent = message.slice(0, cursor);
    if (cursor < message.length) {
      typingTimer = setTimeout(step, 24);
      return;
    }
    nodes.text.classList.remove('is-typing');
    scheduleNext(index);
  };
  typingTimer = setTimeout(step, 180);
}

function scheduleNext(index) {
  if (index >= messages.length - 1) return;
  advanceTimer = setTimeout(() => {
    nodes.bubble.classList.add('is-switching');
    advanceTimer = setTimeout(() => {
      messageIndex = index + 1;
      showMessage(messageIndex);
    }, 180);
  }, 2900);
}

function advance() {
  if (messageIndex >= messages.length - 1) return;
  clearTimers();
  nodes.bubble.classList.add('is-switching');
  advanceTimer = setTimeout(() => {
    messageIndex += 1;
    showMessage(messageIndex, { instant: reduceMotion });
  }, 160);
}

// ---------------------------------------------------------------------------
// Modelo 3D
// ---------------------------------------------------------------------------
function readModelCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(MODEL_CACHE_KEY) || 'null');
    if (!raw || !raw.model || Date.now() - Number(raw.savedAt) > MODEL_CACHE_TTL) return null;
    return raw.model;
  } catch {
    return null;
  }
}

function writeModelCache(model) {
  try {
    localStorage.setItem(MODEL_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), model }));
  } catch {
    // El navegador puede bloquear el almacenamiento local.
  }
}

function clearModelCache() {
  try {
    localStorage.removeItem(MODEL_CACHE_KEY);
  } catch {
    // El navegador puede bloquear el almacenamiento local.
  }
}

function pickQuality() {
  const forced = new URLSearchParams(location.search).get('calidad');
  const forcedMap = { alta: 'high', media: 'medium', baja: 'low', high: 'high', medium: 'medium', low: 'low' };
  if (forcedMap[forced]) return forcedMap[forced];

  const connection = navigator.connection || {};
  const memory = Number(navigator.deviceMemory || 0);
  const cores = Number(navigator.hardwareConcurrency || 0);
  const slowNetwork = connection.saveData || ['slow-2g', '2g', '3g'].includes(connection.effectiveType);
  const smallScreen = window.matchMedia?.('(max-width: 560px)')?.matches;

  if (slowNetwork || smallScreen || (memory && memory <= 2) || (cores && cores <= 4)) return 'low';
  if (
    memory >= 8 &&
    cores >= 8 &&
    window.innerWidth >= 1440 &&
    (!connection.effectiveType || connection.effectiveType === '4g')
  ) {
    return 'high';
  }
  return 'medium';
}

function candidatesFor(model, quality) {
  const order = {
    high: ['gltf_high_url', 'gltf_medium_url', 'gltf_low_url'],
    medium: ['gltf_medium_url', 'gltf_high_url', 'gltf_low_url'],
    low: ['gltf_low_url', 'gltf_medium_url', 'gltf_high_url'],
  }[quality];

  const urls = [];
  const push = (value) => {
    const url = String(value || '').trim();
    if (url && !urls.includes(url)) urls.push(url);
  };

  const configKeys = {
    high: 'modelHighUrl',
    medium: 'modelMediumUrl',
    low: 'modelLowUrl',
  };
  push(CONFIG.welcome?.[configKeys[quality]]);
  push(CONFIG.welcome?.modelHighUrl);
  push(CONFIG.welcome?.modelMediumUrl);
  push(CONFIG.welcome?.modelLowUrl);
  push(CONFIG.welcome?.modelUrl);
  if (model) for (const key of order) push(model[key]);
  for (const url of DEFAULT_MODELS) push(url);
  return urls;
}

function showFallback() {
  nodes.model.classList.remove('is-visible');
  nodes.fallback.classList.remove('is-hidden');
}

function showModel() {
  nodes.model.classList.add('is-visible');
  nodes.fallback.classList.add('is-hidden');
}

async function initModel() {
  let defined = false;
  try {
    defined = await Promise.race([
      customElements.whenDefined('model-viewer').then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 3500)),
    ]);
  } catch {
    defined = false;
  }
  if (!defined || !customElements.get('model-viewer')) {
    showFallback();
    return;
  }

  const viewer = customElements.get('model-viewer');
  if (viewer.meshoptDecoderLocation !== 'assets/js/vendor/meshopt_decoder.js') {
    viewer.meshoptDecoderLocation = 'assets/js/vendor/meshopt_decoder.js';
  }

  const quality = pickQuality();
  const cached = readModelCache();
  let model = cached;

  const result = await Promise.race([
    loadActiveModel()
      .then((row) => ({ row }))
      .catch(() => ({ error: true })),
    new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 8000)),
  ]);
  if (!result.timeout && !result.error) {
    model = result.row;
    if (model) writeModelCache(model);
    else clearModelCache();
  }

  const settings = {
    high: { renderScale: 1, shadow: 0.7, exposure: 1.03 },
    medium: { renderScale: 0.9, shadow: 0.45, exposure: 1.05 },
    low: { renderScale: 0.7, shadow: 0, exposure: 1.08 },
  }[quality];
  nodes.model.setAttribute('render-scale', String(settings.renderScale));
  nodes.model.setAttribute('shadow-intensity', String(settings.shadow));
  nodes.model.setAttribute('exposure', String(settings.exposure));
  for (const attribute of ['disable-zoom', 'disable-pan', 'disable-tap']) {
    nodes.model.setAttribute(attribute, '');
  }

  const poster = CONFIG.welcome?.posterUrl || model?.poster_url;
  if (poster) nodes.model.setAttribute('poster', poster);

  const candidates = candidatesFor(model, quality);
  if (!candidates.length) {
    showFallback();
    return;
  }

  let index = 0;
  let token = 0;

  const tryNext = () => {
    if (index >= candidates.length) {
      showFallback();
      return;
    }
    const url = candidates[index];
    index += 1;
    const current = ++token;

    const timer = setTimeout(() => {
      if (current === token) tryNext();
    }, 30000);

    const onLoad = () => {
      if (current !== token) return;
      clearTimeout(timer);
      cleanup();
      nodes.model.removeAttribute('poster');
      showModel();
    };
    const onError = () => {
      if (current !== token) return;
      clearTimeout(timer);
      cleanup();
      tryNext();
    };
    const cleanup = () => {
      nodes.model.removeEventListener('load', onLoad);
      nodes.model.removeEventListener('error', onError);
    };

    nodes.model.addEventListener('load', onLoad);
    nodes.model.addEventListener('error', onError);
    nodes.model.setAttribute('src', url);
  };

  tryNext();
}

function registerModelCache() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
async function destinationFor(profile) {
  if (isMonitor(profile)) return 'monitoreo.html';
  if (!isSuperadmin(profile)) return 'chat.html';
  try {
    const accounts = await loadAccounts();
    return accounts.some((account) => account.owner_id === profile.id) ? 'chat.html' : 'configuracion.html';
  } catch {
    return 'chat.html';
  }
}

function showFatal(error) {
  document.body.innerHTML = `
    <div class="page-center">
      <div class="card fatal-card">
        <div class="auth-brand">MenutechIA</div>
        <h1>No se pudo abrir la bienvenida</h1>
        <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
        <a class="btn btn-primary" href="login.html">Volver a entrar</a>
      </div>
    </div>`;
}

async function boot() {
  nodes.bubble.addEventListener('click', advance);
  nodes.bubble.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    advance();
  });
  showMessage(0);

  let ctx = null;
  try {
    ctx = await getAuthContext();
  } catch (error) {
    showFatal(error);
    return;
  }

  if (ctx && isMonitor(ctx.profile)) {
    location.replace('monitoreo.html');
    return;
  }

  if (ctx) {
    nodes.user.textContent = ctx.profile.display_name || ctx.profile.email || '';
    nodes.logout.classList.remove('hidden');
    nodes.logout.addEventListener('click', async () => {
      try {
        await signOut();
      } finally {
        location.replace('login.html');
      }
    });
    destination = await destinationFor(ctx.profile);
  } else {
    nodes.user.textContent = '';
    nodes.logout.classList.add('hidden');
    destination = 'login.html';
  }

  nodes.start.disabled = false;
  nodes.start.addEventListener('click', () => {
    nodes.start.disabled = true;
    location.assign(destination);
  });

  registerModelCache();
  initModel().catch(() => showFallback());
}

boot();
