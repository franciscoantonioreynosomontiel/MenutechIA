import { api } from './api.js';
import { logout } from './auth.js';
import { applyBranding, storeBranding } from './runtime.js';
import {
  el,
  escapeHtml,
  formatDate,
  relativeTime,
  statusLabel,
  toast,
} from './util.js';

const state = {
  me: null,
  tab: 'overview',
  developers: [],
  connections: [],
  repositories: [],
  assignments: [],
  pullRequests: [],
  settings: null,
  health: null,
  github: null,
};

const nodes = {
  title: document.getElementById('section-title'),
  subtitle: document.getElementById('section-subtitle'),
  actions: document.getElementById('section-actions'),
  body: document.getElementById('section-body'),
  modalRoot: document.getElementById('modal-root'),
};

/* ----------------------------- helpers ------------------------------ */
function badgeFor(status) {
  if (['active', 'completed', 'merged', 'ok'].includes(status)) return 'badge-ok';
  if (['failed', 'error', 'deleted', 'closed'].includes(status)) return 'badge-danger';
  if (['preparing', 'running', 'queued', 'draft', 'suspended'].includes(status)) return 'badge-warn';
  return 'badge-accent';
}

const badge = (status) =>
  `<span class="badge ${badgeFor(status)}">${escapeHtml(statusLabel(status))}</span>`;

function setSection(title, subtitle, actions = []) {
  nodes.title.textContent = title;
  nodes.subtitle.textContent = subtitle;
  nodes.actions.innerHTML = '';
  for (const action of actions) {
    const button = el(
      `<button class="btn ${action.primary ? 'btn-primary' : ''} btn-sm">${escapeHtml(action.label)}</button>`,
    );
    button.addEventListener('click', action.onClick);
    nodes.actions.append(button);
  }
}

function openModal({ title, subtitle = '', body, submitLabel = 'Guardar', onSubmit }) {
  const backdrop = el(`
    <div class="modal-backdrop">
      <form class="modal" novalidate>
        <h3>${escapeHtml(title)}</h3>
        <p class="modal-sub">${escapeHtml(subtitle)}</p>
        <div class="form-grid">${body}</div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-close>Cancelar</button>
          <button type="submit" class="btn btn-primary">${escapeHtml(submitLabel)}</button>
        </div>
      </form>
    </div>
  `);
  nodes.modalRoot.append(backdrop);
  const form = backdrop.querySelector('form');
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  backdrop.querySelector('[data-close]').addEventListener('click', close);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form).entries()), form);
      close();
    } catch (err) {
      toast(err.message, { type: 'error' });
    } finally {
      submit.disabled = false;
    }
  });
  return { form, close };
}

async function loadPlatformData() {
  const [developers, repositories, assignments] = await Promise.all([
    api('/api/admin/developers'),
    api('/api/admin/github/repositories'),
    api('/api/admin/github/assignments'),
  ]);
  state.developers = developers.developers ?? [];
  state.repositories = repositories.repositories ?? [];
  state.assignments = assignments.assignments ?? [];
}

/* ----------------------------- overview ----------------------------- */
async function renderOverview() {
  setSection('Resumen', 'Estado general de la plataforma y actividad reciente.', [
    {
      label: 'Actualizar',
      onClick: () => renderOverview(),
    },
  ]);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    const data = await api('/api/admin/overview');
    const o = data.overview;
    const stats = [
      ['Developers', o.totalDevelopers, `${o.activeDevelopers} activos`],
      ['Cuentas GitHub', o.githubConnections, 'instalaciones conectadas'],
      ['Repositorios', o.repositories, `${o.activeAssignments} asignados`],
      ['Conversaciones activas', o.activeConversations, `${o.completedConversations} completadas`],
      ['PR pendientes', o.pendingPullRequests, `${o.mergedPullRequests} fusionados`],
    ];
    nodes.body.innerHTML = `
      <div class="stat-grid">
        ${stats
          .map(
            ([label, value, sub]) => `
          <div class="stat">
            <div class="label">${escapeHtml(label)}</div>
            <div class="value">${value ?? 0}</div>
            <div class="small muted" style="margin-top:6px">${escapeHtml(sub)}</div>
          </div>`,
          )
          .join('')}
      </div>

      <div class="stack" style="margin-top: 22px; grid-template-columns: 1.6fr 1fr; display:grid; gap:18px">
        <div class="card">
          <div class="card-title"><h3>Actividad reciente</h3></div>
          ${
            data.activity?.length
              ? `<div class="table-wrap" style="border:none"><table>
                  <thead><tr><th>Tipo</th><th>Título</th><th>Developer</th><th>Estado</th><th>Fecha</th></tr></thead>
                  <tbody>${data.activity
                    .map(
                      (item) => `<tr>
                        <td class="sub">${item.type === 'pull_request' ? 'PR' : 'Conversación'}</td>
                        <td>${escapeHtml(item.title)}</td>
                        <td class="sub">${escapeHtml(item.actor)}</td>
                        <td>${badge(item.status)}</td>
                        <td class="sub">${escapeHtml(relativeTime(item.created_at))}</td>
                      </tr>`,
                    )
                    .join('')}</tbody>
                </table></div>`
              : '<div class="small muted">Sin actividad todavía.</div>'
          }
        </div>
        <div class="card">
          <div class="card-title"><h3>Servicios</h3></div>
          <div class="kv">
            <div class="kv-row"><span class="k">Supabase</span><span class="v">${badge('ok')} conectado</span></div>
            <div class="kv-row"><span class="k">OpenHands</span><span class="v">${badge(
              data.openhands.ok ? 'ok' : 'error',
            )} ${escapeHtml(data.openhands.mode === 'mock' ? 'simulación' : 'agent server')}</span></div>
            <div class="kv-row"><span class="k">Modelo</span><span class="v small">${escapeHtml(
              data.openhands.model ?? '',
            )}</span></div>
          </div>
          <div class="small muted" style="margin-top:14px">${escapeHtml(data.openhands.detail ?? '')}</div>
        </div>
      </div>
    `;
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* ---------------------------- developers ---------------------------- */
function repositoryOptions(selectedId) {
  return [
    '<option value="">Sin repositorio</option>',
    ...state.repositories
      .filter((repo) => repo.active)
      .map(
        (repo) =>
          `<option value="${repo.id}" ${repo.id === selectedId ? 'selected' : ''}>${escapeHtml(repo.fullName)} (${escapeHtml(repo.accountLogin)})</option>`,
      ),
  ].join('');
}

function openDeveloperModal(developer = null) {
  const assignment = developer
    ? state.developers.find((item) => item.id === developer.id)?.assignment
    : null;
  openModal({
    title: developer ? 'Editar developer' : 'Nuevo developer',
    subtitle: developer
      ? 'Actualiza los datos, el estado o el repositorio asignado.'
      : 'Se creará una cuenta con acceso al chat y al repositorio asignado.',
    submitLabel: developer ? 'Guardar cambios' : 'Crear developer',
    body: `
      ${
        developer
          ? ''
          : `<div class="field"><label for="email">Correo electrónico</label>
               <input id="email" name="email" type="email" required placeholder="dev@empresa.com" /></div>`
      }
      <div class="field"><label for="displayName">Nombre</label>
        <input id="displayName" name="displayName" value="${escapeHtml(developer?.displayName ?? '')}" placeholder="Nombre visible" /></div>
      <div class="field"><label for="password">Contraseña ${developer ? '(opcional)' : ''}</label>
        <input id="password" name="password" type="text" ${developer ? '' : 'required'} placeholder="Mínimo 8 caracteres" autocomplete="new-password" /></div>
      <div class="field"><label for="role">Rol</label>
        <select id="role" name="role">
          <option value="developer" ${developer?.role !== 'admin' ? 'selected' : ''}>Developer</option>
          <option value="admin" ${developer?.role === 'admin' ? 'selected' : ''}>Administrador</option>
        </select></div>
      ${
        developer
          ? `<div class="field"><label for="active">Estado</label>
               <select id="active" name="active">
                 <option value="true" ${developer.active ? 'selected' : ''}>Activo</option>
                 <option value="false" ${!developer.active ? 'selected' : ''}>Desactivado</option>
               </select></div>`
          : ''
      }
      <div class="field"><label for="repositoryId">Repositorio asignado</label>
        <select id="repositoryId" name="repositoryId">${repositoryOptions(assignment?.repositoryId)}</select>
        <span class="hint">El developer solo podrá trabajar sobre este repositorio.</span></div>
    `,
    onSubmit: async (values) => {
      if (developer) {
        await api(`/api/admin/developers/${developer.id}`, {
          method: 'PATCH',
          body: {
            displayName: values.displayName,
            role: values.role,
            active: values.active === 'true',
            ...(values.password ? { password: values.password } : {}),
          },
        });
        if (values.repositoryId && values.repositoryId !== assignment?.repositoryId) {
          await api('/api/admin/github/assignments', {
            method: 'POST',
            body: { developerId: developer.id, repositoryId: values.repositoryId },
          });
        } else if (!values.repositoryId && assignment) {
          await api(`/api/admin/github/assignments/${developer.id}`, { method: 'DELETE' });
        }
        toast('Developer actualizado', { type: 'success' });
      } else {
        await api('/api/admin/developers', {
          method: 'POST',
          body: {
            email: values.email,
            displayName: values.displayName,
            password: values.password,
            role: values.role,
            ...(values.repositoryId ? { repositoryId: values.repositoryId } : {}),
          },
        });
        toast('Developer creado', { type: 'success' });
      }
      await loadPlatformData();
      renderDevelopers();
    },
  });
}

async function renderDevelopers() {
  setSection('Developers', 'Cuentas con acceso al chat y su repositorio asignado.', [
    { label: '+ Nuevo developer', primary: true, onClick: () => openDeveloperModal() },
    { label: 'Actualizar', onClick: () => renderDevelopers() },
  ]);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    await loadPlatformData();
    const developers = state.developers;
    nodes.body.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nombre</th><th>Correo</th><th>Estado</th><th>Repositorio asignado</th>
              <th>Última actividad</th><th>Creado</th><th></th>
            </tr>
          </thead>
          <tbody>
            ${
              developers.length
                ? developers
                    .map(
                      (developer) => `
              <tr>
                <td>${escapeHtml(developer.displayName)}${developer.role === 'admin' ? ' <span class="badge badge-plain">admin</span>' : ''}</td>
                <td class="sub">${escapeHtml(developer.email)}</td>
                <td>${badge(developer.active ? 'active' : 'closed')}</td>
                <td>${developer.assignment ? escapeHtml(developer.assignment.fullName) : '<span class="muted">Sin asignar</span>'}</td>
                <td class="sub">${escapeHtml(developer.lastSeenAt ? relativeTime(developer.lastSeenAt) : '—')}</td>
                <td class="sub">${escapeHtml(formatDate(developer.createdAt, { withTime: false }))}</td>
                <td><button class="btn btn-sm" data-edit="${developer.id}">Editar</button></td>
              </tr>`,
                    )
                    .join('')
                : '<tr><td colspan="7" class="muted">Todavía no hay developers.</td></tr>'
            }
          </tbody>
        </table>
      </div>
      <p class="small muted" style="margin-top:14px">
        Los developers se crean en Supabase Auth con contraseña y su perfil se registra en
        <code>profiles</code>. Solo el administrador puede crearlos, activarlos o desactivarlos.
      </p>
    `;
    nodes.body.querySelectorAll('[data-edit]').forEach((button) => {
      button.addEventListener('click', () => {
        const developer = state.developers.find((item) => item.id === button.dataset.edit);
        openDeveloperModal(developer);
      });
    });
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* --------------------------- integrations --------------------------- */
async function renderIntegrations() {
  setSection('Integraciones GitHub', 'Conecta varias cuentas personales u organizaciones.', []);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    const data = await api('/api/admin/github/connections');
    state.connections = data.connections ?? [];

    const actions = [];
    if (data.configured) {
      actions.push({
        label: '+ Conectar cuenta',
        primary: true,
        onClick: async () => {
          try {
            const { url } = await api('/api/admin/github/install-url');
            window.location.href = url;
          } catch (err) {
            toast(err.message, { type: 'error' });
          }
        },
      });
      actions.push({
        label: 'Sincronizar todo',
        onClick: async () => {
          try {
            const result = await api('/api/admin/github/sync', { method: 'POST' });
            toast(`${result.connections} conexiones y ${result.repositories} repositorios sincronizados`, {
              type: 'success',
            });
            renderIntegrations();
          } catch (err) {
            toast(err.message, { type: 'error' });
          }
        },
      });
    }
    setSection('Integraciones GitHub', 'Conecta varias cuentas personales u organizaciones.', actions);

    if (!data.configured) {
      nodes.body.innerHTML = `
        <div class="card">
          <div class="card-title"><h3>GitHub App sin configurar</h3></div>
          <p class="text-dim small" style="line-height:1.7">
            La función <code>api</code> de Supabase necesita las credenciales de una GitHub App
            para listar instalaciones, obtener tokens de instalación y crear Pull Requests.
            Configúralas en Supabase → Edge Functions → Secrets:
            <code>GITHUB_APP_ID</code>, <code>GITHUB_APP_PRIVATE_KEY</code>,
            <code>GITHUB_APP_SLUG</code> y <code>GITHUB_WEBHOOK_SECRET</code>.
          </p>
          <p class="small muted" style="margin-top:12px">Guía paso a paso: <code>docs/SETUP.md</code></p>
        </div>`;
      return;
    }

    nodes.body.innerHTML = `
      <div class="stack">
        ${
          state.connections.length
            ? state.connections
                .map(
                  (connection) => `
          <div class="card connection-card">
            <div class="spread">
              <div class="account-pill">
                ${connection.avatarUrl ? `<img src="${escapeHtml(connection.avatarUrl)}" alt="" />` : ''}
                <div>
                  <div style="font-weight:600">${escapeHtml(connection.accountLogin)}</div>
                  <div class="small muted">${escapeHtml(connection.accountType)} · instalación ${escapeHtml(String(connection.installationId))}</div>
                </div>
              </div>
              <div class="row">
                ${badge(connection.status)}
                <button class="btn btn-sm" data-sync="${connection.id}">Sincronizar</button>
                <button class="btn btn-sm btn-danger" data-remove="${connection.id}">Desconectar</button>
              </div>
            </div>
            <div class="small text-dim">
              ${connection.repositoryCount} repositorios activos · ${connection.assignedCount} asignados ·
              conectada ${escapeHtml(formatDate(connection.createdAt))}
            </div>
          </div>`,
                )
                .join('')
            : '<div class="card small muted">No hay cuentas conectadas. Pulsa «Conectar cuenta» para instalar la GitHub App.</div>'
        }
      </div>
      <div class="card" style="margin-top:18px">
        <div class="card-title"><h3>Webhook</h3></div>
        <p class="small text-dim">
          Configura el webhook de la GitHub App apuntando a la función
          <code id="webhook-url">/functions/v1/github-webhook</code> de tu proyecto Supabase, con los
          eventos <code>installation</code>, <code>installation_repositories</code> y
          <code>pull_request</code>.
        </p>
      </div>
    `;

    nodes.body.querySelectorAll('[data-sync]').forEach((button) => {
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const result = await api(`/api/admin/github/connections/${button.dataset.sync}/sync`, {
            method: 'POST',
          });
          toast(`${result.repositories} repositorios sincronizados`, { type: 'success' });
          renderIntegrations();
        } catch (err) {
          toast(err.message, { type: 'error' });
        } finally {
          button.disabled = false;
        }
      });
    });

    nodes.body.querySelectorAll('[data-remove]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm('¿Desconectar esta cuenta? Se desactivarán sus repositorios y asignaciones.')) return;
        try {
          await api(`/api/admin/github/connections/${button.dataset.remove}`, { method: 'DELETE' });
          toast('Cuenta desconectada', { type: 'success' });
          renderIntegrations();
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      });
    });
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* --------------------------- repositories --------------------------- */
async function renderRepositories() {
  setSection('Repositorios', 'Repositorios disponibles por cuenta y su developer asignado.', [
    { label: 'Actualizar', onClick: () => renderRepositories() },
  ]);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    await loadPlatformData();
    if (!state.repositories.length) {
      nodes.body.innerHTML =
        '<div class="card muted small">No hay repositorios. Conecta una cuenta de GitHub y sincroniza.</div>';
      return;
    }
    const groups = new Map();
    for (const repository of state.repositories) {
      const typeLabel = repository.accountType === 'Organization' ? 'Organización' : 'Cuenta personal';
      const key = `${repository.accountLogin} (${typeLabel})`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(repository);
    }

    nodes.body.innerHTML = [...groups.entries()]
      .map(
        ([account, repositories]) => `
        <div class="card" style="margin-bottom:18px">
          <div class="card-title">
            <h3>${escapeHtml(account)}</h3>
            <span class="badge badge-plain">${repositories.length} ${repositories.length === 1 ? 'repositorio' : 'repositorios'}</span>
          </div>
          <div class="table-wrap" style="border:none">
            <table>
              <thead><tr><th>Repositorio</th><th>Rama</th><th>Pages</th><th>Developer</th><th>Estado</th><th></th></tr></thead>
              <tbody>
                ${repositories
                  .map(
                    (repository) => `
                  <tr>
                    <td>
                      <a href="${escapeHtml(repository.htmlUrl)}" target="_blank" rel="noopener">${escapeHtml(repository.fullName)}</a>
                      <div class="sub">${escapeHtml(repository.name)}</div>
                    </td>
                    <td class="sub">${escapeHtml(repository.defaultBranch)}</td>
                    <td class="sub">${
                      repository.pagesUrl
                        ? `<a href="${escapeHtml(repository.pagesUrl)}" target="_blank" rel="noopener">Abrir</a>`
                        : '<span class="muted">Sin URL</span>'
                    }</td>
                    <td>
                      <select data-assign="${repository.id}" style="min-width:170px">
                        <option value="">Sin asignar</option>
                        ${state.developers
                          .filter((developer) => developer.role === 'developer')
                          .map(
                            (developer) =>
                              `<option value="${developer.id}" ${developer.id === repository.assignedDeveloperId ? 'selected' : ''}>${escapeHtml(developer.displayName)}</option>`,
                          )
                          .join('')}
                      </select>
                    </td>
                    <td>${badge(repository.active ? 'active' : 'closed')}</td>
                    <td class="row">
                      <button class="btn btn-sm" data-pages="${repository.id}">Pages</button>
                      <button class="btn btn-sm" data-toggle="${repository.id}">${repository.active ? 'Desactivar' : 'Activar'}</button>
                    </td>
                  </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>`,
      )
      .join('');

    nodes.body.querySelectorAll('[data-assign]').forEach((select) => {
      select.addEventListener('change', async () => {
        const repositoryId = select.dataset.assign;
        try {
          if (!select.value) {
            const repository = state.repositories.find((item) => item.id === repositoryId);
            if (repository?.assignedDeveloperId) {
              await api(`/api/admin/github/assignments/${repository.assignedDeveloperId}`, {
                method: 'DELETE',
              });
            }
          } else {
            await api('/api/admin/github/assignments', {
              method: 'POST',
              body: { developerId: select.value, repositoryId },
            });
          }
          toast('Asignación actualizada', { type: 'success' });
          renderRepositories();
        } catch (err) {
          toast(err.message, { type: 'error' });
          renderRepositories();
        }
      });
    });

    nodes.body.querySelectorAll('[data-pages]').forEach((button) => {
      button.addEventListener('click', () => {
        const repository = state.repositories.find((item) => item.id === button.dataset.pages);
        openModal({
          title: 'GitHub Pages',
          subtitle: repository.fullName,
          body: `
            <div class="field"><label for="pagesUrl">URL publicada</label>
              <input id="pagesUrl" name="pagesUrl" value="${escapeHtml(repository.pagesUrl ?? '')}" placeholder="https://usuario.github.io/repositorio" /></div>
            <p class="small muted">Déjalo vacío para ocultar el acceso. Usa «Consultar Pages» para leer el estado desde GitHub.</p>
          `,
          onSubmit: async (values) => {
            await api(`/api/admin/github/repositories/${repository.id}`, {
              method: 'PATCH',
              body: { pagesUrl: values.pagesUrl || null },
            });
            toast('URL de Pages guardada', { type: 'success' });
            renderRepositories();
          },
        });
      });
    });

    nodes.body.querySelectorAll('[data-toggle]').forEach((button) => {
      button.addEventListener('click', async () => {
        const repository = state.repositories.find((item) => item.id === button.dataset.toggle);
        try {
          await api(`/api/admin/github/repositories/${repository.id}`, {
            method: 'PATCH',
            body: { active: !repository.active },
          });
          renderRepositories();
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      });
    });
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* --------------------------- pull requests -------------------------- */
async function renderPullRequests() {
  setSection('Pull Requests', 'Los developers solo pueden consultarlos; el merge se hace en GitHub.', [
    {
      label: 'Actualizar estados',
      primary: true,
      onClick: async () => {
        try {
          const result = await api('/api/pull-requests/refresh', { method: 'POST' });
          toast(`${result.updated} Pull Requests actualizados`, { type: 'success' });
          renderPullRequests();
        } catch (err) {
          toast(err.message, { type: 'error' });
        }
      },
    },
  ]);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    const data = await api('/api/pull-requests?refresh=1');
    state.pullRequests = data.pullRequests ?? [];
    if (!state.pullRequests.length) {
      nodes.body.innerHTML = '<div class="card muted small">Todavía no se ha creado ningún Pull Request.</div>';
      return;
    }
    nodes.body.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>PR</th><th>Título</th><th>Repositorio</th><th>Developer</th><th>Estado</th><th>Cambios</th><th>Fecha</th><th></th></tr></thead>
          <tbody>
            ${state.pullRequests
              .map(
                (pr) => `
              <tr>
                <td class="sub">#${pr.number}</td>
                <td>${escapeHtml(pr.title)}</td>
                <td class="sub">${escapeHtml(pr.repositoryFullName)}</td>
                <td class="sub">${escapeHtml(pr.developerName ?? pr.developerEmail)}</td>
                <td>${badge(pr.status)}</td>
                <td class="sub">${pr.filesChanged?.length ?? 0} archivos · +${pr.additions ?? 0}/-${pr.deletions ?? 0}</td>
                <td class="sub">${escapeHtml(formatDate(pr.createdAt))}</td>
                <td class="row">
                  <a class="btn btn-sm" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener">Revisar</a>
                </td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* ----------------------------- settings ------------------------------ */
async function renderSettings() {
  setSection('Configuración', 'Identidad visual, motor de IA y estado de las integraciones.', []);
  nodes.body.innerHTML = '<div class="small muted">Cargando…</div>';
  try {
    const data = await api('/api/admin/settings');
    state.settings = data.settings;
    state.health = data.openhands;
    const s = data.settings;
    nodes.body.innerHTML = `
      <form id="settings-form" class="stack" style="max-width:760px">
        <div class="card">
          <div class="card-title"><h3>Identidad de la plataforma</h3></div>
          <div class="form-grid">
            <div class="cols">
              <div class="field"><label for="platformName">Nombre</label>
                <input id="platformName" name="platformName" value="${escapeHtml(s.platform_name ?? '')}" /></div>
              <div class="field"><label for="accent">Color de acento</label>
                <input id="accent" name="accent" type="color" value="${escapeHtml(s.platform_accent ?? '#6d5efc')}" style="height:42px;padding:4px" /></div>
            </div>
            <div class="field"><label for="logoUrl">URL del logotipo</label>
              <input id="logoUrl" name="logoUrl" value="${escapeHtml(s.platform_logo_url ?? '')}" placeholder="https://…/logo.svg" /></div>
          </div>
        </div>

        <div class="card">
          <div class="card-title"><h3>Motor de IA</h3></div>
          <div class="form-grid">
            <div class="cols">
              <div class="field"><label for="llmProvider">Proveedor</label>
                <input id="llmProvider" name="llmProvider" value="${escapeHtml(s.llm_provider ?? 'openai')}" /></div>
              <div class="field"><label for="llmModel">Modelo</label>
                <input id="llmModel" name="llmModel" value="${escapeHtml(s.llm_model ?? '')}" placeholder="gpt-4.1" /></div>
            </div>
            <div class="cols">
              <div class="field"><label for="maxIterations">Iteraciones máximas</label>
                <input id="maxIterations" name="maxIterations" type="number" min="1" max="1000" value="${escapeHtml(String(s.max_iterations ?? 80))}" /></div>
              <div class="field"><label for="prBranchPrefix">Prefijo de rama</label>
                <input id="prBranchPrefix" name="prBranchPrefix" value="${escapeHtml(s.pr_branch_prefix ?? 'openhands')}" /></div>
            </div>
            <div class="field"><label for="autoCreatePullRequest">Pull Request automático</label>
              <select id="autoCreatePullRequest" name="autoCreatePullRequest">
                <option value="true" ${s.auto_create_pull_request ? 'selected' : ''}>Sí, al terminar la tarea</option>
                <option value="false" ${!s.auto_create_pull_request ? 'selected' : ''}>No</option>
              </select></div>
            <p class="small muted">
              Las claves de API y la URL del Agent Server se configuran en el servidor
              (<code>LLM_API_KEY</code>, <code>OPENHANDS_URL</code>, <code>OPENHANDS_API_KEY</code>).
            </p>
          </div>
        </div>

        <div class="card">
          <div class="card-title"><h3>Estado de las integraciones</h3></div>
          <div class="kv">
            <div class="kv-row"><span class="k">OpenHands</span><span class="v">${badge(state.health?.ok ? 'ok' : 'error')} ${escapeHtml(state.health?.mode === 'mock' ? 'simulación' : 'agent server')}</span></div>
            <div class="kv-row"><span class="k">URL Agent Server</span><span class="v small">${escapeHtml(state.health?.publicUrl ?? state.health?.url ?? '—')}</span></div>
            <div class="kv-row"><span class="k">Modelo activo</span><span class="v small">${escapeHtml(data.llm.model)}</span></div>
            <div class="kv-row"><span class="k">Clave LLM</span><span class="v">${badge(data.llm.apiKeyConfigured ? 'ok' : 'error')} ${data.llm.apiKeyConfigured ? 'configurada' : 'ausente'}</span></div>
            <div class="kv-row"><span class="k">GitHub App</span><span class="v">${badge(data.github.configured ? 'ok' : 'error')} ${data.github.configured ? escapeHtml(data.github.appSlug ?? '') : 'sin configurar'}</span></div>
            <div class="kv-row"><span class="k">Webhook</span><span class="v">${badge(data.github.webhookConfigured ? 'ok' : 'error')}</span></div>
            <div class="kv-row"><span class="k">Límite de tarea</span><span class="v small">${data.limits.timeoutMinutes} min</span></div>
          </div>
        </div>

        <div class="row"><button class="btn btn-primary" type="submit">Guardar configuración</button></div>
      </form>
    `;

    nodes.body.querySelector('#settings-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form).entries());
      try {
        const updated = await api('/api/admin/settings', {
          method: 'PUT',
          body: {
            platformName: values.platformName,
            logoUrl: values.logoUrl,
            accent: values.accent,
            llmProvider: values.llmProvider,
            llmModel: values.llmModel,
            maxIterations: Number(values.maxIterations),
            prBranchPrefix: values.prBranchPrefix,
            autoCreatePullRequest: values.autoCreatePullRequest === 'true',
          },
        });
        storeBranding({
          platformName: updated.settings.platform_name,
          accent: updated.settings.platform_accent,
          logoUrl: updated.settings.platform_logo_url,
        });
        toast('Configuración guardada', { type: 'success' });
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
    });
  } catch (err) {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

/* ------------------------------- boot -------------------------------- */
const TABS = {
  overview: renderOverview,
  developers: renderDevelopers,
  integrations: renderIntegrations,
  repositories: renderRepositories,
  'pull-requests': renderPullRequests,
  settings: renderSettings,
};

function selectTab(tab) {
  state.tab = TABS[tab] ? tab : 'overview';
  document.querySelectorAll('.nav-item[data-tab]').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === state.tab);
  });
  const url = new URL(window.location.href);
  url.searchParams.set('tab', state.tab);
  history.replaceState(null, '', url);
  TABS[state.tab]().catch((err) => {
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  });
}

async function boot() {
  applyBranding();
  document.getElementById('logout').addEventListener('click', logout);
  document.querySelectorAll('.nav-item[data-tab]').forEach((button) => {
    button.addEventListener('click', () => selectTab(button.dataset.tab));
  });

  try {
    const me = await api('/api/auth/me');
    if (me.user.role !== 'admin') {
      window.location.href = 'chat.html';
      return;
    }
    state.me = me.user;
    const name = me.user.displayName || me.user.email;
    document.getElementById('admin-name').textContent = name;
    document.getElementById('admin-avatar').textContent = name.slice(0, 1).toUpperCase();
    if (me.settings) {
      storeBranding({
        platformName: me.settings.platformName,
        accent: me.settings.accent,
        logoUrl: me.settings.logoUrl,
      });
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('github') === 'connected') {
      toast('Cuenta de GitHub conectada. Sincronizando repositorios…', { type: 'success' });
      api('/api/admin/github/sync', { method: 'POST' })
        .then(() => {
          params.delete('github');
          history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
        })
        .catch(() => {});
    }
    selectTab(params.get('tab') ?? 'overview');
  } catch (err) {
    if (err.message === 'not_authenticated' || err.status === 401) {
      window.location.href = 'index.html';
      return;
    }
    nodes.body.innerHTML = `<div class="card" style="color:var(--danger)">${escapeHtml(err.message)}</div>`;
  }
}

boot();
