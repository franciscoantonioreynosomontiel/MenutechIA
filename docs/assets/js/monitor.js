import { escapeHtml, friendlyError, getAuthContext, isMonitor, signOut } from './core.js';
import { mountPanels } from './panels.js';

const nodes = {
  email: document.getElementById('nav-email'),
  logout: document.getElementById('logout'),
  root: document.getElementById('objectives-root'),
};

async function boot() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) {
      location.replace('login.html');
      return;
    }
    if (!isMonitor(ctx.profile)) {
      location.replace('index.html');
      return;
    }
    nodes.email.textContent = ctx.profile.email ?? '';
    nodes.logout.addEventListener('click', async () => {
      await signOut();
      location.replace('login.html');
    });
    await mountPanels({ ctx, mode: 'monitor', objectivesRoot: nodes.root, ideasRoot: null });
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudieron abrir los objetivos</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
          <a class="btn btn-primary" href="login.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
