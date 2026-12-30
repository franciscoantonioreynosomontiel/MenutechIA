import {
  AUTH,
  OhClient,
  cleanBrandText,
  confirmAction,
  createKeyLoader,
  dbCreateAccount,
  dbCreateObjective,
  dbCreateUser,
  dbDeleteAccount,
  dbDeleteUser,
  dbDiagnose,
  dbIsSuperadmin,
  dbSetSecret,
  dbSetUserActive,
  dbUpdateAccount,
  dbUpdateProfile,
  dbUpdateUserAccount,
  el,
  escapeHtml,
  friendlyError,
  getAuthContext,
  isSuperadmin,
  loadAccounts,
  loadObjectiveAssignees,
  loadObjectives,
  loadProfiles,
  signOut,
  toast,
} from './core.js';
import { mountModelManager } from './model-manager.js';
import { formatDate } from './util.js';

async function cleanupMyDuplicateAccounts() {
  const { data, error } = await AUTH.rpc('mt_cleanup_my_duplicate_accounts');
  if (error) throw error;
  return Number(data) || 0;
}

const nodes = {
  navEmail: document.getElementById('nav-email'),
  logout: document.getElementById('logout'),
  userForm: document.getElementById('user-form'),
  userName: document.getElementById('user-name'),
  userEmail: document.getElementById('user-email'),
  userPassword: document.getElementById('user-password'),
  userRole: document.getElementById('user-role'),
  userSubmit: document.getElementById('user-submit'),
  userError: document.getElementById('user-error'),
  userGrid: document.getElementById('user-grid'),
  usersRefresh: document.getElementById('users-refresh'),
  objectiveForm: document.getElementById('objective-form'),
  objectiveTitle: document.getElementById('objective-title'),
  objectiveRepo: document.getElementById('objective-repo'),
  objectiveAssignees: document.getElementById('objective-assignees'),
  objectiveSubmit: document.getElementById('objective-submit'),
  objectiveError: document.getElementById('objective-error'),
  objectiveList: document.getElementById('objective-list'),
  modelRefresh: document.getElementById('model-refresh'),
};

let ctx = null;
let profiles = [];
let accounts = [];
let objectives = [];
let objectiveAssignees = [];
const objectiveDevs = new Set();
let secrets = new Map();
let keyStatus = new Map();
const reposByAccount = new Map();
const providersByAccount = new Map();
const keyEdit = new Set();
const cardErrors = new Map();

function setError(node, message = '') {
  node.textContent = message;
  node.classList.toggle('hidden', !message);
}

const PERMISSION_ERROR = /row-level security|permission denied/i;

function accessNotice(
  reason = 'La base de datos no reconoce esta sesión con acceso total, así que no puede crear ni editar tarjetas. Vuelve a entrar y, si el aviso sigue apareciendo, tu perfil necesita revisarse.',
  email = ctx?.profile?.email ?? '',
) {
  document.body.innerHTML = `
    <div class="page-center">
      <div class="card fatal-card">
        <div class="auth-brand">MenutechIA</div>
        <h1>Tu sesión no tiene acceso total</h1>
        <p class="muted">${escapeHtml(reason)}</p>
        ${email ? `<p class="muted">${escapeHtml(email)}</p>` : ''}
        <button class="btn btn-primary" type="button" id="access-relogin">Volver a entrar</button>
      </div>
    </div>`;
  const button = document.getElementById('access-relogin');
  button?.addEventListener('click', async () => {
    button.disabled = true;
    await signOut();
    location.replace('index.html');
  });
}

async function verifyServerAccess() {
  try {
    return await dbIsSuperadmin();
  } catch {
    return true;
  }
}

async function diagnosePermission() {
  let result = null;
  try {
    result = await dbDiagnose();
  } catch {
    return null;
  }
  if (!result) return null;
  console.error('[menutech] diagnóstico de permisos:', result);
  const email = result.email || (ctx?.profile?.email ?? '');
  if (result.role !== 'superadmin') {
    return {
      page: true,
      email,
      reason: 'Esta sesión no tiene el perfil de acceso total en la base de datos, así que no puede crear ni editar tarjetas. Vuelve a entrar y, si sigue igual, revisa el perfil de este correo.',
    };
  }
  if (!result.active) {
    return {
      page: true,
      email,
      reason: 'Este perfil está desconectado en la base de datos, así que no puede crear ni editar tarjetas. Vuelve a conectarlo.',
    };
  }
  if (result.accounts !== 'ok') {
    return { message: 'La base no permite crear ni editar tarjetas con esta sesión.' };
  }
  if (result.keys !== 'ok') {
    return { message: 'La base no permite guardar claves con esta sesión.' };
  }
  return { message: 'La base rechazó la operación. Vuelve a intentarlo.' };
}

// Devuelve null cuando ya reemplazó la página con el aviso de acceso.
async function reportWriteError(error, fallback) {
  if (!PERMISSION_ERROR.test(String(error?.message ?? ''))) return friendlyError(error, fallback);
  const help = await diagnosePermission();
  if (help?.page) {
    accessNotice(help.reason, help.email);
    return null;
  }
  if (help?.message) return help.message;
  if (!(await verifyServerAccess())) {
    accessNotice();
    return null;
  }
  return friendlyError(error, fallback);
}

function renderNav() {
  if (nodes.navEmail) nodes.navEmail.textContent = ctx?.profile?.display_name || ctx?.profile?.email || '';
}

function mainAccount() {
  const mine = accounts.filter((account) => account.owner_id === ctx?.profile?.id);
  return (
    mine.find((account) => /principal/i.test(account?.label ?? '') || account?.slug === 'principal') ??
    mine[0] ??
    null
  );
}

function isMainAccount(account) {
  return Boolean(account) && account.id === mainAccount()?.id;
}

const ROLE_ORDER = { superadmin: 0, dev: 1, admin: 2, monitor: 3 };

function sortedProfiles() {
  return [...profiles].sort((a, b) => {
    const diff = (ROLE_ORDER[a.role] ?? 4) - (ROLE_ORDER[b.role] ?? 4);
    return diff || profileName(a).localeCompare(profileName(b), 'es');
  });
}

function accountFor(profile) {
  if (profile.id === ctx?.profile?.id) return mainAccount();
  if (profile.role !== 'dev') return null;
  return accounts.find((account) => account.owner_id === profile.id) ?? null;
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function nextSlug(base) {
  const takenSlugs = new Set(accounts.map((account) => account.slug));
  const takenSecrets = new Set(accounts.map((account) => account.vault_secret_name));
  let slug = base;
  let index = 2;
  while (takenSlugs.has(slug) || takenSecrets.has(`menutech-${slug}`)) {
    slug = `${base}-${index}`;
    index += 1;
  }
  return slug;
}

async function newCard({ label, base, ownerId }) {
  const slug = nextSlug(base);
  const insert = (value) =>
    dbCreateAccount({
      label,
      slug: value,
      owner_id: ownerId,
      vault_secret_name: `menutech-${value}`,
    });
  try {
    return await insert(slug);
  } catch (error) {
    if (!/duplicate key|unique/i.test(String(error?.message ?? ''))) throw error;
    return insert(`${base}-${Math.random().toString(36).slice(2, 6)}`);
  }
}

async function createCardFor(profile) {
  return newCard({
    label: profile.display_name || profile.email || 'Dev',
    base: slugify(profile.display_name || profile.email) || 'dev',
    ownerId: profile.id,
  });
}

async function ensureMainCard() {
  if (mainAccount()) return;
  try {
    const created = await newCard({
      label: ctx.profile.display_name || ctx.profile.email || 'Principal',
      base: 'principal',
      ownerId: ctx.profile.id,
    });
    if (created) accounts.push(created);
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudo crear la tarjeta.');
    if (message) cardErrors.set(ctx.profile.id, message);
  }
}

async function ensureDevCards() {
  const owners = new Set(accounts.map((account) => account.owner_id));
  const failed = [];
  for (const profile of profiles) {
    if (profile.role !== 'dev' || owners.has(profile.id)) continue;
    try {
      const created = await createCardFor(profile);
      if (created) accounts.push(created);
      cardErrors.delete(profile.id);
    } catch (error) {
      const message = await reportWriteError(error, 'No se pudo crear la tarjeta.');
      if (!message) return failed;
      cardErrors.set(profile.id, message);
      failed.push(profileName(profile));
    }
  }
  return failed;
}

function assignedApiNames(profileId) {
  return accounts
    .filter((account) => account.owner_id === profileId && (isMainAccount(account) || profileId !== ctx?.profile?.id))
    .map((account) => cleanBrandText(account.label || 'Cuenta'));
}

const ROLE_LABELS = { superadmin: 'Superadmin', admin: 'Admin', dev: 'Dev', monitor: 'Monitor' };

function roleLabel(role) {
  return ROLE_LABELS[role] ?? 'Dev';
}

function roleOptions(current) {
  const roles = ['dev', 'admin', 'monitor'];
  if (current === 'superadmin') roles.unshift('superadmin');
  return roles
    .map((role) => `<option value="${role}" ${role === current ? 'selected' : ''}>${roleLabel(role)}</option>`)
    .join('');
}

function canManageProfile(profile) {
  return profile.id !== ctx.profile.id && profile.role !== 'superadmin';
}

function profileName(profile) {
  return cleanBrandText(profile.display_name || profile.email || 'Usuario');
}

function userEditor(profile) {
  const id = escapeHtml(profile.id);
  const value = (text) => escapeHtml(text ?? '');
  return `
    <div class="user-editor hidden" data-editor="${id}">
      <div class="field">
        <label>Nombre</label>
        <input data-edit="name" value="${value(profile.display_name)}" autocomplete="off" />
      </div>
      <div class="field">
        <label>Correo</label>
        <input data-edit="email" type="email" value="${value(profile.email)}" autocomplete="off" />
      </div>
      <div class="field">
        <label>Nueva contraseña</label>
        <input data-edit="password" type="password" placeholder="Dejar vacío para no cambiarla" autocomplete="new-password" />
      </div>
      <div class="form-actions">
        <button class="btn btn-sm btn-primary" type="button" data-action="save-edit" data-id="${id}">Guardar</button>
        <button class="btn btn-sm btn-ghost" type="button" data-action="cancel-edit" data-id="${id}">Cancelar</button>
      </div>
    </div>`;
}

function initialsOf(value) {
  const text = String(value ?? '').trim();
  if (!text) return '?';
  if (text.includes('@') && !text.includes(' ')) return text.slice(0, 2).toUpperCase();
  return text
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function colorOf(value) {
  let hash = 0;
  for (const char of String(value ?? '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 6;
}

function avatarOf(profile) {
  const name = profileName(profile);
  return `<span class="avatar av-${colorOf(name)}">${escapeHtml(initialsOf(name))}</span>`;
}

function cardStatus(profile, account) {
  if (profile.is_active === false) return '<span class="pill is-error">Inhabilitado</span>';
  if (!account) return '';
  return keyStatus.get(account.id)
    ? '<span class="pill is-ok">Lista</span>'
    : '<span class="pill is-warn">Falta clave</span>';
}

function findProfile(id) {
  return profiles.find((profile) => profile.id === id) ?? null;
}

function editorFor(id) {
  return [...nodes.userGrid.querySelectorAll('.user-editor')].find((node) => node.dataset.editor === id) ?? null;
}

function openEditor(id, open) {
  const editor = editorFor(id);
  if (!editor) return;
  editor.classList.toggle('hidden', !open);
  if (open) editor.querySelector('[data-edit="name"]')?.focus();
}

function secretNameOf(account) {
  return secrets.get(account.id) || account.vault_secret_name || '';
}

function repoName(repo) {
  return repo?.name || String(repo?.full_name ?? '').split('/').pop() || 'Repositorio';
}

function repoOptions(account) {
  const repos = reposByAccount.get(account.id) ?? [];
  const stored = account.default_repository;
  const list = repos.slice();
  if (stored && !list.some((repo) => repo.full_name === stored)) {
    list.unshift({ full_name: stored, name: repoName({ full_name: stored }) });
  }
  return [
    '<option value="">Sin repositorio fijo</option>',
    ...list.map((repo) => `<option value="${escapeHtml(repo.full_name)}" ${repo.full_name === stored ? 'selected' : ''}>${escapeHtml(repoName(repo))}</option>`),
  ].join('');
}

function providerOptions(account) {
  const providers = providersByAccount.get(account.id) ?? [];
  const selected = account.git_provider_id == null ? '' : String(account.git_provider_id);
  const options = ['<option value="">Automática</option>'];
  for (const provider of providers) {
    const state = provider.needs_reconnect
      ? ' (necesita reconectar)'
      : provider.connected === false
        ? ' (sin conectar)'
        : '';
    const label = `${provider.title || provider.provider_type}${state}`;
    options.push(
      `<option value="${escapeHtml(provider.id)}" ${String(provider.id) === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`,
    );
  }
  return options.join('');
}

function keyBlock(account, hasKey, editingKey) {
  const id = escapeHtml(account.id);
  if (hasKey && !editingKey) {
    return `
      <div class="key-saved">
        <span class="pill is-ok">Clave guardada</span>
        <button class="btn btn-sm btn-ghost" type="button" data-action="change-key" data-id="${id}">Cambiar</button>
      </div>`;
  }

  const label = hasKey ? 'Nueva clave' : 'Clave de la cuenta';
  const placeholder = hasKey ? 'Pega la nueva clave' : 'Pega la clave de la cuenta';
  return `
    <label class="field">
      <span>${label}</span>
      <input type="password" data-action="key" data-id="${id}" placeholder="${placeholder}" autocomplete="new-password" spellcheck="false" />
    </label>
    <div class="key-actions">
      <button class="btn btn-sm btn-primary" type="button" data-action="save-key" data-id="${id}">Guardar clave</button>
      ${hasKey ? `<button class="btn btn-sm btn-ghost" type="button" data-action="cancel-key" data-id="${id}">Cancelar</button>` : ''}
    </div>`;
}

function repoBlock(account, hasKey) {
  if (!hasKey) return '';
  const id = escapeHtml(account.id);
  return `
    <label class="field">
      <span>Repositorio por defecto</span>
      <select data-action="repo" data-id="${id}">${repoOptions(account)}</select>
    </label>
    <label class="field">
      <span>Conexión de repositorios</span>
      <select data-action="provider" data-id="${id}">${providerOptions(account)}</select>
    </label>
    <div class="row">
      <button class="btn btn-sm" type="button" data-action="repos" data-id="${id}">Cargar repositorios</button>
      <button class="btn btn-sm" type="button" data-action="providers" data-id="${id}">Cargar conexiones</button>
      <button class="btn btn-sm btn-ghost" type="button" data-action="test-git" data-id="${id}">Probar conexión</button>
    </div>
    <p class="hint">Si hay varias conexiones, elige la que tenga permiso de escritura. La automática puede usar otra.</p>`;
}

function missingAccountBlock(profile) {
  if (profile.role === 'admin' || profile.role === 'monitor') {
    return '<div class="user-card-body"><p class="hint">Este rol no usa cuenta ni clave.</p></div>';
  }
  const id = escapeHtml(profile.id);
  const error = cardErrors.get(profile.id);
  return `
    <div class="user-card-body">
      <p class="hint">${escapeHtml(error || 'Falta la tarjeta de cuenta.')}</p>
      <button class="btn btn-sm" type="button" data-action="create-card" data-id="${id}">Crear tarjeta</button>
    </div>`;
}

function accountBlock(profile, account) {
  if (!account) return missingAccountBlock(profile);
  const id = escapeHtml(account.id);
  const hasKey = Boolean(keyStatus.get(account.id));
  return `
    <div class="user-card-body">
      <div class="user-card-row">
        <label class="field">
          <span>Nombre de la tarjeta</span>
          <input data-action="label" data-id="${id}" value="${escapeHtml(account.label ?? '')}" maxlength="80" autocomplete="off" />
        </label>
        <label class="field">
          <span>Cuenta de repositorios</span>
          <input data-action="github" data-id="${id}" value="${escapeHtml(account.github_login || '')}" placeholder="@usuario" autocomplete="off" />
        </label>
      </div>
      ${keyBlock(account, hasKey, keyEdit.has(account.id))}
      ${repoBlock(account, hasKey)}
      <label class="switch-field">
        <span class="switch-title">Publicar directo en la rama principal</span>
        <input class="switch" type="checkbox" data-action="auto" data-id="${id}" ${account.auto_main ? 'checked' : ''} />
      </label>
    </div>`;
}

function restaurantsBlock(profile) {
  const id = escapeHtml(profile.id);
  const enabled = profile.role === 'superadmin' || profile.can_restaurants === true;
  const locked = profile.role === 'superadmin' || !canManageProfile(profile);
  return `
    <label class="switch-field user-card-rest">
      <span class="switch-title">Restaurantes</span>
      <input class="switch" type="checkbox" data-action="restaurants" data-id="${id}" ${enabled ? 'checked' : ''} ${locked ? 'disabled' : ''} />
    </label>`;
}

function cardFooter(profile, manageable) {
  const id = escapeHtml(profile.id);
  const active = profile.is_active !== false;
  return `
    <footer class="user-card-foot">
      <select data-action="role" data-id="${id}" aria-label="Rol" ${manageable ? '' : 'disabled'}>
        ${roleOptions(profile.role ?? 'dev')}
      </select>
      <div class="user-card-actions">
        <button class="btn btn-sm btn-ghost" type="button" data-action="edit" data-id="${id}">Editar</button>
        ${manageable ? `
          <button class="btn btn-sm btn-ghost" type="button" data-action="toggle" data-id="${id}">${active ? 'Desconectar' : 'Conectar'}</button>
          <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-id="${id}">Eliminar</button>
        ` : ''}
      </div>
    </footer>`;
}

function userCard(profile) {
  const id = escapeHtml(profile.id);
  const account = accountFor(profile);
  const manageable = canManageProfile(profile);
  const editable = profile.id === ctx.profile.id || manageable;
  return el(`
    <article class="user-card" data-user="${id}">
      <header class="user-card-head">
        ${avatarOf(profile)}
        <div class="user-card-id">
          <div class="user-card-name">
            <span class="user-card-title">${escapeHtml(profileName(profile))}</span>
            ${isMainAccount(account) ? '<span class="pill is-ok">Principal</span>' : ''}
          </div>
          <div class="user-card-email">${escapeHtml(profile.email || '')}</div>
        </div>
        ${cardStatus(profile, account)}
      </header>
      ${accountBlock(profile, account)}
      ${restaurantsBlock(profile)}
      ${cardFooter(profile, manageable)}
      ${editable ? userEditor(profile) : ''}
    </article>
  `);
}

function renderCards() {
  nodes.userGrid.innerHTML = '';
  const list = sortedProfiles();
  if (!list.length) {
    nodes.userGrid.append(el('<p class="hint">Todavía no hay usuarios.</p>'));
    return;
  }
  for (const profile of list) nodes.userGrid.append(userCard(profile));
}

const OBJECTIVE_STATUS = {
  pendiente: 'Pendiente',
  en_revision: 'En revisión',
  completado: 'Completado',
};

function objectiveDevProfiles() {
  return profiles
    .filter((profile) => profile.role === 'dev' && profile.is_active !== false)
    .sort((a, b) => profileName(a).localeCompare(profileName(b), 'es'));
}

function renderObjectiveAssignees() {
  if (!nodes.objectiveAssignees) return;
  const devs = objectiveDevProfiles();
  const ids = new Set(devs.map((profile) => profile.id));
  for (const id of [...objectiveDevs]) {
    if (!ids.has(id)) objectiveDevs.delete(id);
  }
  if (!devs.length) {
    nodes.objectiveAssignees.innerHTML = '<p class="hint">Crea un dev para asignar objetivos.</p>';
    return;
  }
  nodes.objectiveAssignees.innerHTML = devs
    .map((profile) => {
      const selected = objectiveDevs.has(profile.id);
      return `
        <button class="assignee-chip ${selected ? 'is-selected' : ''}" type="button"
          data-objective-chip="${escapeHtml(profile.id)}" aria-pressed="${selected}">
          ${avatarOf(profile)}
          <span>${escapeHtml(profileName(profile).split(/\s+/)[0])}</span>
          <span class="chip-check">✓</span>
        </button>`;
    })
    .join('');
}

function repoHref(url) {
  const value = String(url ?? '').trim();
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value}`;
}

function repoLabel(url) {
  const clean = String(url ?? '').replace(/\/+$/, '').replace(/\.git$/i, '');
  return clean.split('/').filter(Boolean).pop() || 'Repositorio';
}

function renderObjectiveList() {
  if (!nodes.objectiveList) return;
  if (!objectives.length) {
    nodes.objectiveList.innerHTML = '<p class="hint">Todavía no hay objetivos.</p>';
    return;
  }
  nodes.objectiveList.innerHTML = objectives
    .map((objective) => {
      const rows = objectiveAssignees.filter((row) => row.objective_id === objective.id);
      const people = rows
        .map((row) => {
          const profile = profiles.find((item) => item.id === row.profile_id);
          const name = profile ? profileName(profile) : 'Equipo';
          return `<span class="admin-obj-person">${escapeHtml(name)} · ${escapeHtml(OBJECTIVE_STATUS[row.status] ?? '')}</span>`;
        })
        .join('');
      const status = OBJECTIVE_STATUS[objective.status] ?? '';
      const tone = objective.status === 'completado' ? 'is-ok' : objective.status === 'en_revision' ? 'is-warn' : '';
      const repo = objective.repository_url
        ? `<a class="admin-obj-repo" href="${escapeHtml(repoHref(objective.repository_url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(repoLabel(objective.repository_url))}</a>`
        : '';
      return `
        <article class="admin-obj">
          <div class="admin-obj-head">
            <p class="admin-obj-title">${escapeHtml(objective.title)}</p>
            <span class="pill ${tone}">${escapeHtml(status)}</span>
          </div>
          <div class="admin-obj-meta">
            <span>${escapeHtml(formatDate(objective.created_at, { withTime: false }))}</span>
            ${people}
            ${repo}
          </div>
        </article>`;
    })
    .join('');
}

async function loadObjectiveData() {
  const [nextObjectives, nextAssignees] = await Promise.all([
    loadObjectives().catch(() => []),
    loadObjectiveAssignees().catch(() => []),
  ]);
  objectives = nextObjectives;
  objectiveAssignees = nextAssignees;
  renderObjectiveAssignees();
  renderObjectiveList();
}

async function handleCreateObjective(event) {
  event.preventDefault();
  if (!nodes.objectiveForm) return;
  setError(nodes.objectiveError);
  const title = nodes.objectiveTitle.value.trim();
  const repo = nodes.objectiveRepo.value.trim();
  if (!title) {
    setError(nodes.objectiveError, 'Escribe el objetivo.');
    nodes.objectiveTitle.focus();
    return;
  }
  if (!objectiveDevs.size) {
    setError(nodes.objectiveError, 'Elige al menos una persona.');
    return;
  }
  nodes.objectiveSubmit.disabled = true;
  try {
    await dbCreateObjective({
      title,
      assignees: [...objectiveDevs],
      repositoryUrl: repo || null,
    });
    nodes.objectiveTitle.value = '';
    nodes.objectiveRepo.value = '';
    objectiveDevs.clear();
    await loadObjectiveData();
    toast('Objetivo creado.', { type: 'success' });
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudo crear el objetivo.');
    if (message) setError(nodes.objectiveError, message);
  } finally {
    nodes.objectiveSubmit.disabled = false;
  }
}

async function refresh({ createMissing = false } = {}) {
  const [nextProfiles, nextAccounts] = await Promise.all([loadProfiles(), loadAccounts()]);
  profiles = nextProfiles;
  accounts = nextAccounts;
  if (createMissing) {
    await ensureMainCard();
    const failed = await ensureDevCards();
    if (failed.length) toast(`No se pudo crear la tarjeta de ${failed.join(', ')}.`, { type: 'error' });
  }
  secrets = new Map(accounts.map((account) => [account.id, account.vault_secret_name]));
  const entries = await Promise.all(
    accounts.map(async (account) => {
      try {
        const { data, error } = await AUTH.rpc('mt_account_has_key', { p_account_id: account.id });
        return [account.id, error ? false : Boolean(data)];
      } catch {
        return [account.id, false];
      }
    }),
  );
  keyStatus = new Map(entries);
  renderNav();
  renderCards();
  await loadObjectiveData();
}

async function handleCreateUser(event) {
  event.preventDefault();
  setError(nodes.userError);
  nodes.userSubmit.disabled = true;
  nodes.userSubmit.textContent = 'Creando…';
  try {
    const fullName = nodes.userName.value.trim();
    const email = nodes.userEmail.value.trim();
    const password = nodes.userPassword.value;
    const role = nodes.userRole.value || 'dev';
    if (!fullName || !email || password.length < 6) {
      throw new Error('Completa nombre, correo y una contraseña de al menos 6 caracteres.');
    }
    await dbCreateUser({ email, password, full_name: fullName, role });
    nodes.userForm.reset();
    nodes.userRole.value = 'dev';
    toast('Usuario creado.', { type: 'success' });
    await refresh({ createMissing: true });
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudo crear el usuario.');
    if (message) setError(nodes.userError, message);
  } finally {
    nodes.userSubmit.disabled = false;
    nodes.userSubmit.textContent = 'Crear usuario';
  }
}

async function handleRoleChange(event) {
  const select = event.target.closest('select[data-action="role"]');
  if (!select || select.disabled) return;
  const profile = findProfile(select.dataset.id);
  if (!profile) return;
  const role = select.value;
  if (role === profile.role) return;
  if ((role === 'admin' || role === 'monitor') && assignedApiNames(profile.id).length) {
    const ok = confirmAction('Ese rol no puede usar cuentas. La persona perderá el acceso al chat de sus cuentas. ¿Continuar?');
    if (!ok) {
      select.value = profile.role;
      return;
    }
  }
  select.disabled = true;
  try {
    await dbUpdateProfile(profile.id, { role });
    toast('Rol actualizado.', { type: 'success' });
    await refresh({ createMissing: true });
  } catch (error) {
    select.disabled = false;
    select.value = profile.role;
    const message = await reportWriteError(error, 'No se pudo cambiar el rol.');
    if (message) toast(message, { type: 'error' });
  }
}

async function saveUserEdits(profile, button) {
  const editor = editorFor(profile.id);
  if (!editor) return;
  const name = editor.querySelector('[data-edit="name"]').value.trim();
  const email = editor.querySelector('[data-edit="email"]').value.trim();
  const password = editor.querySelector('[data-edit="password"]').value;

  if (!name) {
    toast('Escribe el nombre.', { type: 'error' });
    return;
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    toast('El correo no es válido.', { type: 'error' });
    return;
  }
  if (password && password.length < 6) {
    toast('La contraseña debe tener al menos 6 caracteres.', { type: 'error' });
    return;
  }

  const changes = {};
  if (name !== (profile.display_name ?? '')) changes.full_name = name;
  if (email !== (profile.email ?? '')) changes.email = email;
  if (password) changes.password = password;
  if (!Object.keys(changes).length) {
    openEditor(profile.id, false);
    return;
  }

  button.disabled = true;
  button.textContent = 'Guardando…';
  try {
    await dbUpdateUserAccount(profile.id, changes);
    openEditor(profile.id, false);
    toast('Usuario actualizado.', { type: 'success' });
    await refresh();
  } catch (error) {
    button.disabled = false;
    button.textContent = 'Guardar';
    const message = await reportWriteError(error, 'No se pudo actualizar el usuario.');
    if (message) toast(message, { type: 'error' });
  }
}

async function createCard(profile, button) {
  button.disabled = true;
  button.textContent = 'Creando…';
  try {
    const created = await createCardFor(profile);
    if (created) {
      accounts.push(created);
      secrets.set(created.id, created.vault_secret_name);
      keyStatus.set(created.id, false);
    }
    cardErrors.delete(profile.id);
    renderCards();
    toast('Tarjeta creada.', { type: 'success' });
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudo crear la tarjeta.');
    if (!message) return;
    cardErrors.set(profile.id, message);
    button.disabled = false;
    button.textContent = 'Crear tarjeta';
    renderCards();
  }
}

async function handleUserAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const profile = findProfile(button.dataset.id);
  if (!profile) return;
  const action = button.dataset.action;

  if (action === 'create-card') {
    await createCard(profile, button);
    return;
  }
  if (action === 'edit') {
    openEditor(profile.id, true);
    return;
  }
  if (action === 'cancel-edit') {
    openEditor(profile.id, false);
    return;
  }
  if (action === 'save-edit') {
    await saveUserEdits(profile, button);
    return;
  }

  if (action === 'toggle') {
    const active = profile.is_active === false;
    if (!active && !confirmAction(`¿Desconectar a ${profileName(profile)}? No podrá entrar hasta que lo conectes de nuevo.`)) {
      return;
    }
    button.disabled = true;
    try {
      await dbSetUserActive(profile.id, active);
      toast(active ? 'Usuario conectado.' : 'Usuario desconectado.', { type: 'success' });
      await refresh();
    } catch (error) {
      button.disabled = false;
      const message = await reportWriteError(error, 'No se pudo cambiar la conexión.');
      if (message) toast(message, { type: 'error' });
    }
    return;
  }

  if (action === 'delete') {
    const owned = accounts.filter((account) => account.owner_id === profile.id);
    const extra = owned.length ? ' También se borrará su tarjeta de cuenta con su historial.' : '';
    if (!confirmAction(`¿Eliminar a ${profileName(profile)}?${extra} Esta acción no se puede deshacer.`)) return;
    button.disabled = true;
    try {
      try {
        await dbDeleteUser(profile.id);
      } catch (error) {
        if (!owned.length) throw error;
        for (const account of owned) await dbDeleteAccount(account.id);
        await dbDeleteUser(profile.id);
      }
      toast('Usuario eliminado.', { type: 'success' });
      await refresh();
    } catch (error) {
      button.disabled = false;
      const message = await reportWriteError(error, 'No se pudo eliminar el usuario.');
      if (message) toast(message, { type: 'error' });
    }
  }
}

async function handleRestaurantsChange(event) {
  const input = event.target.closest('input[data-action="restaurants"]');
  if (!input || input.disabled) return;
  const profile = findProfile(input.dataset.id);
  if (!profile || profile.role === 'superadmin') return;
  const next = input.checked;
  input.disabled = true;
  try {
    await dbUpdateProfile(profile.id, { can_restaurants: next });
    profile.can_restaurants = next;
    toast(next ? 'Panel de restaurantes activado.' : 'Panel de restaurantes desactivado.', { type: 'success' });
  } catch (error) {
    input.checked = !next;
    const message = await reportWriteError(error, 'No se pudo cambiar el acceso a Restaurantes.');
    if (message) toast(message, { type: 'error' });
  } finally {
    input.disabled = false;
  }
}

function handleUserChange(event) {
  if (event.target.closest('select[data-action="role"]')) handleRoleChange(event);
  else if (event.target.closest('input[data-action="restaurants"]')) handleRestaurantsChange(event);
}

async function saveAccountKey(account, input, button) {
  const value = input.value.trim();
  if (!value) {
    toast('Pega la clave de la cuenta.', { type: 'error' });
    input.focus();
    return;
  }
  const secretName = secretNameOf(account);
  if (!secretName) {
    toast('Esta cuenta no tiene nombre de clave. Guarda la clave de nuevo.', { type: 'error' });
    return;
  }
  input.disabled = true;
  button.disabled = true;
  button.textContent = 'Guardando…';
  try {
    await dbSetSecret(secretName, value);
    keyEdit.delete(account.id);
    input.value = '';
    keyStatus.set(account.id, true);
    renderCards();
    toast('Clave guardada.', { type: 'success' });
  } catch (error) {
    input.disabled = false;
    button.disabled = false;
    button.textContent = 'Guardar clave';
    const message = await reportWriteError(error, 'No se pudo guardar la clave.');
    if (message) toast(message, { type: 'error' });
  }
}

function focusKeyInput(accountId) {
  requestAnimationFrame(() => {
    const input = [...document.querySelectorAll('input[data-action="key"]')]
      .find((node) => node.dataset.id === accountId);
    input?.focus();
  });
}

async function handleAccountAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const account = accounts.find((item) => item.id === button.dataset.id);
  if (!account) return;
  if (button.dataset.action === 'repos') {
    await loadReposForAccount(account);
  } else if (button.dataset.action === 'providers') {
    await loadProvidersForAccount(account);
  } else if (button.dataset.action === 'test-git') {
    await testGitConnection(account, button);
  } else if (button.dataset.action === 'change-key') {
    keyEdit.add(account.id);
    renderCards();
    focusKeyInput(account.id);
  } else if (button.dataset.action === 'cancel-key') {
    keyEdit.delete(account.id);
    renderCards();
  } else if (button.dataset.action === 'save-key') {
    const input = button.closest('.user-card')?.querySelector('input[data-action="key"]');
    if (input) await saveAccountKey(account, input, button);
  }
}

async function loadProvidersForAccount(account) {
  if (!keyStatus.get(account.id)) {
    toast('Guarda primero la clave de esta cuenta.', { type: 'error' });
    return;
  }
  try {
    const client = new OhClient(account, createKeyLoader(account));
    const data = await client.gitProviders();
    const items = Array.isArray(data) ? data : data?.items ?? [];
    providersByAccount.set(account.id, items);
    if (account.git_provider_id != null && !items.some((item) => item.id === account.git_provider_id)) {
      account.git_provider_id = null;
      dbUpdateAccount(account.id, { git_provider_id: null }).catch(() => {});
    }
    renderCards();
    toast(
      items.length ? 'Conexiones cargadas.' : 'Esta cuenta no tiene conexiones de repositorios.',
      { type: items.length ? 'success' : 'error' },
    );
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudieron cargar las conexiones.');
    if (message) toast(message, { type: 'error' });
  }
}

async function testGitConnection(account, button) {
  if (!keyStatus.get(account.id)) {
    toast('Guarda primero la clave de esta cuenta.', { type: 'error' });
    return;
  }
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Comprobando…';
  try {
    const client = new OhClient(account, createKeyLoader(account));
    const providersRequest =
      typeof client.gitProviders === 'function' ? client.gitProviders().catch(() => null) : Promise.resolve(null);
    const [providers, info, repos] = await Promise.all([
      providersRequest,
      client.gitInfo().catch(() => null),
      client.gitRepositories().catch(() => null),
    ]);
    const providerList = Array.isArray(providers) ? providers : providers?.items ?? [];
    providersByAccount.set(account.id, providerList);
    const selectedId = account.git_provider_id == null ? null : Number(account.git_provider_id);
    const provider = selectedId
      ? providerList.find((item) => item.id === selectedId)
      : providerList.find((item) => item.provider_type === 'github');
    if (selectedId && !provider) {
      throw new Error('La conexión elegida ya no existe. Carga las conexiones y elige otra.');
    }
    if (provider && !provider.connected) {
      throw new Error('La cuenta no tiene una conexión de repositorios activa. Vuelve a conectarla.');
    }
    if (provider?.needs_reconnect) {
      throw new Error('La conexión de repositorios necesita reconectarse antes de publicar cambios.');
    }
    if (provider && typeof client.checkGitProvider === 'function') {
      const check = await client.checkGitProvider(provider.id).catch(() => null);
      if (check && (check.status === 'invalid' || check.needs_reconnect)) {
        throw new Error('La conexión de repositorios necesita reconectarse antes de publicar cambios.');
      }
    }
    const items = Array.isArray(repos?.items) ? repos.items : [];
    if (!info && !items.length) throw new Error('No se pudo comprobar la conexión de repositorios.');
    if (!items.length) throw new Error('Esta cuenta no tiene repositorios visibles.');
    const login = info?.login ? `@${info.login}` : null;
    const expected = String(account.github_login ?? '').replace(/^@/, '').toLowerCase();
    if (expected && info?.login && info.login.toLowerCase() !== expected) {
      toast(
        `La conexión es de ${login}, no de @${expected}. Vuelve a autorizarla en esta cuenta.`,
        { type: 'error', timeout: 8000 },
      );
      return;
    }
    if (account.default_repository && !items.some((repo) => repo.full_name === account.default_repository)) {
      toast(
        `La conexión${login ? ` de ${login}` : ''} no ve el repositorio por defecto. Revisa su permiso de lectura y escritura.`,
        { type: 'error', timeout: 8000 },
      );
      return;
    }
    toast(
      `Conexión correcta${login ? ` como ${login}` : ''} · ${items.length} repositorios. Debe tener permiso de escritura para publicar cambios.`,
      { type: 'success', timeout: 8000 },
    );
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudo comprobar la conexión de repositorios.');
    if (message) toast(message, { type: 'error' });
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

async function loadReposForAccount(account) {
  if (!keyStatus.get(account.id)) {
    toast('Guarda primero la clave de esta cuenta.', { type: 'error' });
    return;
  }
  try {
    const client = new OhClient(account, createKeyLoader(account));
    const data = await client.gitRepositories();
    const items = data?.items ?? [];
    reposByAccount.set(account.id, items);
    renderCards();
    toast(
      items.length
        ? 'Repositorios cargados.'
        : 'Esta cuenta no tiene repositorios. Revisa su conexión.',
      { type: items.length ? 'success' : 'error' },
    );
  } catch (error) {
    const message = await reportWriteError(error, 'No se pudieron cargar los repositorios.');
    if (message) toast(message, { type: 'error' });
  }
}

async function handleLabelChange(event) {
  const input = event.target.closest('input[data-action="label"]');
  if (!input) return;
  const account = accounts.find((item) => item.id === input.dataset.id);
  if (!account) return;
  const value = input.value.trim();
  if (!value) {
    input.value = account.label ?? '';
    return;
  }
  if (value === account.label) return;
  input.disabled = true;
  try {
    const updated = await dbUpdateAccount(account.id, { label: value });
    Object.assign(account, updated);
    toast('Tarjeta actualizada.', { type: 'success' });
  } catch (error) {
    input.disabled = false;
    input.value = account.label ?? '';
    const message = await reportWriteError(error, 'No se pudo actualizar la tarjeta.');
    if (message) toast(message, { type: 'error' });
  }
}

async function handleGithubChange(event) {
  const input = event.target.closest('input[data-action="github"]');
  if (!input) return;
  const account = accounts.find((item) => item.id === input.dataset.id);
  if (!account) return;
  const value = input.value.trim() || null;
  if (value === (account.github_login ?? null)) return;
  input.disabled = true;
  try {
    const updated = await dbUpdateAccount(account.id, { github_login: value });
    Object.assign(account, updated);
    toast('Cuenta de repositorios guardada.', { type: 'success' });
  } catch (error) {
    input.disabled = false;
    input.value = account.github_login ?? '';
    const message = await reportWriteError(error, 'No se pudo guardar la cuenta de repositorios.');
    if (message) toast(message, { type: 'error' });
  }
}

async function handleRepoChange(event) {
  const select = event.target.closest('select[data-action="repo"]');
  if (!select) return;
  const account = accounts.find((item) => item.id === select.dataset.id);
  if (!account) return;
  const value = select.value || null;
  if (value === account.default_repository) return;
  select.disabled = true;
  try {
    const updated = await dbUpdateAccount(account.id, { default_repository: value });
    Object.assign(account, updated);
    toast(value ? 'Repositorio guardado.' : 'Repositorio por defecto quitado.', { type: 'success' });
  } catch (error) {
    select.disabled = false;
    select.value = account.default_repository ?? '';
    const message = await reportWriteError(error, 'No se pudo guardar el repositorio.');
    if (message) toast(message, { type: 'error' });
  }
}

async function handleAutoChange(event) {
  const input = event.target.closest('input[data-action="auto"]');
  if (!input || !isSuperadmin(ctx?.profile)) return;
  const account = accounts.find((item) => item.id === input.dataset.id);
  if (!account) return;
  const next = input.checked;
  input.disabled = true;
  try {
    const updated = await dbUpdateAccount(account.id, { auto_main: next });
    Object.assign(account, updated);
    toast(next ? 'Publicará directo en la rama principal.' : 'Publicará con una propuesta de cambios.', { type: 'success' });
  } catch (error) {
    input.checked = !next;
    const message = await reportWriteError(error, 'No se pudo cambiar la publicación.');
    if (message) toast(message, { type: 'error' });
  } finally {
    input.disabled = false;
  }
}

async function handleProviderChange(event) {
  const select = event.target.closest('select[data-action="provider"]');
  if (!select) return;
  const account = accounts.find((item) => item.id === select.dataset.id);
  if (!account) return;
  const value = select.value ? Number(select.value) : null;
  select.disabled = true;
  try {
    const updated = await dbUpdateAccount(account.id, { git_provider_id: value });
    Object.assign(account, updated);
    account.git_provider_id = value;
    toast(value ? 'Conexión de repositorios guardada.' : 'Usará la conexión automática.', { type: 'success' });
  } catch (error) {
    select.disabled = false;
    select.value = account.git_provider_id == null ? '' : String(account.git_provider_id);
    const message = await reportWriteError(error, 'No se pudo guardar la conexión.');
    if (message) toast(message, { type: 'error' });
  }
}

function handleAccountChange(event) {
  if (event.target.closest('input[data-action="label"]')) {
    handleLabelChange(event);
  } else if (event.target.closest('input[data-action="github"]')) {
    handleGithubChange(event);
  } else if (event.target.closest('select[data-action="repo"]')) {
    handleRepoChange(event);
  } else if (event.target.closest('select[data-action="provider"]')) {
    handleProviderChange(event);
  } else if (event.target.closest('input[data-action="auto"]')) {
    handleAutoChange(event);
  }
}

function handleKeyEnter(event) {
  if (event.key !== 'Enter') return;
  const input = event.target.closest('input[data-action="key"]');
  if (!input) return;
  event.preventDefault();
  input.closest('.user-card')?.querySelector('button[data-action="save-key"]')?.click();
}

function bind() {
  nodes.userForm.addEventListener('submit', handleCreateUser);
  nodes.objectiveForm?.addEventListener('submit', handleCreateObjective);
  nodes.objectiveAssignees?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-objective-chip]');
    if (!chip) return;
    const id = chip.dataset.objectiveChip;
    if (objectiveDevs.has(id)) objectiveDevs.delete(id);
    else objectiveDevs.add(id);
    chip.classList.toggle('is-selected', objectiveDevs.has(id));
    chip.setAttribute('aria-pressed', String(objectiveDevs.has(id)));
  });
  nodes.userGrid.addEventListener('click', handleUserAction);
  nodes.userGrid.addEventListener('click', handleAccountAction);
  nodes.userGrid.addEventListener('change', handleUserChange);
  nodes.userGrid.addEventListener('change', handleAccountChange);
  nodes.userGrid.addEventListener('keydown', handleKeyEnter);
  nodes.usersRefresh.addEventListener('click', async () => {
    nodes.usersRefresh.disabled = true;
    try {
      await refresh({ createMissing: true });
      toast('Datos actualizados.', { type: 'success' });
    } catch (error) {
      const message = await reportWriteError(error, 'No se pudo actualizar.');
      if (message) toast(message, { type: 'error' });
    } finally {
      nodes.usersRefresh.disabled = false;
    }
  });
  nodes.logout.addEventListener('click', async () => {
    await signOut();
    location.replace('index.html');
  });
  AUTH?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace('index.html');
  });
}

async function boot() {
  if (!AUTH) {
    document.body.innerHTML = '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar la conexión interna</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
    return;
  }
  try {
    ctx = await getAuthContext();
    if (!ctx) {
      location.replace('index.html');
      return;
    }
    if (!isSuperadmin(ctx.profile)) {
      document.body.innerHTML = `
        <div class="page-center">
          <div class="card fatal-card">
            <div class="auth-brand">MenutechIA</div>
            <h1>Esta página es privada</h1>
            <p class="muted">Solo la persona que administra la cuenta puede entrar aquí.</p>
            <a class="btn btn-primary" href="chat.html">Volver al chat</a>
          </div>
        </div>`;
      return;
    }
    if (!(await verifyServerAccess())) {
      accessNotice();
      return;
    }
    await cleanupMyDuplicateAccounts().catch(() => {});
    bind();
    await refresh({ createMissing: true });
    mountModelManager({
      root: document.getElementById('model-manager'),
      refreshButton: nodes.modelRefresh,
    }).catch(() => {
      const root = document.getElementById('model-manager');
      if (root) root.innerHTML = '<p class="model-empty">No se pudo cargar la gestión de modelos.</p>';
    });
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudo abrir Configuración</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
          <a class="btn btn-primary" href="index.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
