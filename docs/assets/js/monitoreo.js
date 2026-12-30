import {
  escapeHtml,
  friendlyError,
  getAuthContext,
  isAdmin,
  isMonitor,
  isSuperadmin,
  roleOf,
  signOut,
} from './core.js';
import { mountPanels } from './panels.js';

const nodes = {
  email: document.getElementById('nav-email'),
  logout: document.getElementById('logout'),
  chat: document.getElementById('chat-link'),
  config: document.getElementById('config-link'),
  objectives: document.getElementById('objectives-root'),
  ideas: document.getElementById('ideas-root'),
};

function canUseRestaurants(profile) {
  return isSuperadmin(profile) || (profile?.is_active !== false && profile.can_restaurants === true);
}

function showFatal(error) {
  document.body.innerHTML = `
    <div class="page-center">
      <div class="card fatal-card">
        <div class="auth-brand">MenutechIA</div>
        <h1>No se pudo abrir el monitoreo</h1>
        <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
        <a class="btn btn-primary" href="index.html">Volver a entrar</a>
      </div>
    </div>`;
}

async function boot() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      location.replace('index.html');
      return;
    }
    if (roleOf(ctx.profile) === 'dev') {
      location.replace('chat.html');
      return;
    }
    const staff = isSuperadmin(ctx.profile) || isAdmin(ctx.profile) || isMonitor(ctx.profile);
    if (!staff) {
      location.replace('chat.html');
      return;
    }

    if (nodes.email) nodes.email.textContent = ctx.profile.display_name || ctx.profile.email || '';
    nodes.chat?.classList.toggle(
      'hidden',
      !(isSuperadmin(ctx.profile) || isAdmin(ctx.profile) || (isMonitor(ctx.profile) && canUseRestaurants(ctx.profile))),
    );
    nodes.config?.classList.toggle('hidden', !isSuperadmin(ctx.profile));

    const ideasRoot = isSuperadmin(ctx.profile) || isAdmin(ctx.profile) ? nodes.ideas : null;
    if (ideasRoot) ideasRoot.classList.remove('hidden');

    nodes.logout.addEventListener('click', async () => {
      await signOut();
      location.replace('index.html');
    });

    await mountPanels({
      ctx,
      mode: 'review',
      objectivesRoot: nodes.objectives,
      ideasRoot,
    });
  } catch (error) {
    showFatal(error);
  }
}

boot();
