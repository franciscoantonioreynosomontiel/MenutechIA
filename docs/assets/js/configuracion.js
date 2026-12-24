import {
  AUTH,
  DEFAULT_OH_BASE,
  OhClient,
  SUPABASE_USERS_URL,
  accountLabel,
  createKeyLoader,
  dbCreateAccount,
  dbCreateUser,
  dbSetSecret,
  dbUpdateAccount,
  el,
  escapeHtml,
  friendlyError,
  getAuthContext,
  isSuperadmin,
  loadAccountSecrets,
  loadAccounts,
  loadProfiles,
  ownerOf,
  signOut,
  toast,
} from './core.js';

const nodes = {
  navEmail: document.getElementById('nav-email'),
  logout: document.getElementById('logout'),
  userForm: document.getElementById('user-form'),
  userName: document.getElementById('user-name'),
  userEmail: document.getElementById('user-email'),
  userPassword: document.getElementById('user-password'),
  userSubmit: document.getElementById('user-submit'),
  userError: document.getElementById('user-error'),
  userHint: document.getElementById('user-hint'),
  supabaseUsers: document.getElementById('supabase-users'),
  userList: document.getElementById('user-list'),
  accountForm: document.getElementById('account-form'),
  accountId: document.getElementById('account-id'),
  accountLabel: document.getElementById('account-label'),
  accountOwner: document.getElementById('account-owner'),
  accountSubmit: document.getElementById('account-submit'),
  accountReset: document.getElementById('account-reset'),
  accountError: document.getElementById('account-error'),
  accountList: document.getElementById('account-list'),
  accountsRefresh: document.getElementById('accounts-refresh'),
};

let ctx = null;
let profiles = [];
let accounts = [];
let secrets = new Map();
let keyStatus = new Map();
let editingId = null;
const reposByAccount = new Map();
const keyEdit = new Set();

function setError(node, message = '') {
  node.textContent = message;
  node.classList.toggle('hidden', !message);
}

function clearErrors() {
  setError(nodes.userError);
  setError(nodes.accountError);
}

function renderNav() {
  nodes.navEmail.textContent = ctx?.profile?.email ?? '';
  nodes.supabaseUsers.href = SUPABASE_USERS_URL;
}

function assignedApiNames(profileId) {
  return accounts
    .filter((account) => account.owner_id === profileId)
    .map((account) => account.label || accountLabel(account));
}

function renderUsers() {
  nodes.userList.innerHTML = '';
  if (!profiles.length) {
    nodes.userList.append(el('<p class="hint">Todavía no hay usuarios.</p>'));
    return;
  }

  for (const profile of profiles) {
    const isMe = profile.id === ctx.profile.id;
    const apis = assignedApiNames(profile.id);
    nodes.userList.append(
      el(`
        <div class="user-row">
          <div class="user-main">
            <div class="user-name">${escapeHtml(profile.display_name || profile.email || 'Usuario')}${isMe ? ' · Tú' : ''}</div>
            <div class="user-sub">${escapeHtml(profile.email || '')}</div>
          </div>
          <span class="user-api">${apis.length ? `API: ${escapeHtml(apis.join(', '))}` : 'Sin API'}</span>
        </div>
      `),
    );
  }
}

function renderOwners() {
  const selected = nodes.accountOwner.value;
  nodes.accountOwner.innerHTML = '';
  for (const profile of profiles) {
    if (profile.role === 'admin' && profile.id !== ctx?.profile?.id) continue;
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = profile.display_name || profile.email || 'Usuario';
    nodes.accountOwner.append(option);
  }
  if (selected && profiles.some((profile) => profile.id === selected)) {
    nodes.accountOwner.value = selected;
  } else if (editingId) {
    const account = accounts.find((item) => item.id === editingId);
    if (account?.owner_id) nodes.accountOwner.value = account.owner_id;
  } else if (ctx?.profile?.id) {
    nodes.accountOwner.value = ctx.profile.id;
  }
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
    '<option value="">Elige un repositorio</option>',
    ...list.map((repo) => `<option value="${escapeHtml(repo.full_name)}" ${repo.full_name === stored ? 'selected' : ''}>${escapeHtml(repoName(repo))}</option>`),
  ].join('');
}

function accountStatus(account, hasKey) {
  if (!hasKey) return { label: 'Falta clave', className: 'is-warn' };
  if (!account.default_repository) return { label: 'Falta repositorio', className: 'is-warn' };
  return { label: 'Lista', className: 'is-ok' };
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

  const label = hasKey ? 'Nueva clave' : 'Clave de OpenHands';
  const placeholder = hasKey ? 'Pega la nueva clave' : 'Pega la API key de OpenHands';
  const cancel = hasKey
    ? `<button class="btn btn-sm btn-ghost" type="button" data-action="cancel-key" data-id="${id}">Cancelar</button>`
    : '';
  return `
    <div class="key-row">
      <label class="key-field">
        <span>${label}</span>
        <input type="password" data-action="key" data-id="${id}" placeholder="${placeholder}" autocomplete="new-password" spellcheck="false" />
      </label>
      <button class="btn btn-sm btn-primary" type="button" data-action="save-key" data-id="${id}">Guardar clave</button>
      ${cancel}
    </div>`;
}

function renderAccounts() {
  nodes.accountList.innerHTML = '';
  if (!accounts.length) {
    nodes.accountList.append(el('<p class="hint">Todavía no hay APIs. Crea la primera arriba.</p>'));
    return;
  }

  for (const account of accounts) {
    const owner = ownerOf(account, profiles);
    const hasKey = Boolean(keyStatus.get(account.id));
    const status = accountStatus(account, hasKey);
    const repoBlock = hasKey
      ? `
        <div class="repo-row">
          <label class="repo-field">
            <span>Repositorio</span>
            <select data-action="repo" data-id="${escapeHtml(account.id)}">${repoOptions(account)}</select>
          </label>
          <button class="btn btn-sm" type="button" data-action="repos" data-id="${escapeHtml(account.id)}">Cargar repositorios</button>
        </div>`
      : '<p class="hint">Guarda la clave para cargar el repositorio.</p>';

    const card = el(`
      <article class="account-card">
        <div class="account-top">
          <div>
            <div class="account-name">${escapeHtml(account.label || accountLabel(account))}</div>
            <div class="account-owner">Usuario: ${escapeHtml(owner?.display_name || owner?.email || 'Sin asignar')}</div>
          </div>
          <span class="pill ${status.className}">${status.label}</span>
        </div>
        ${keyBlock(account, hasKey, keyEdit.has(account.id))}
        ${repoBlock}
        <label class="switch-field">
          <span class="switch-text">
            <span class="switch-title">Publicar directo en main</span>
            <span class="hint">Si está activo, el agente sube los cambios sin Pull Request.</span>
          </span>
          <input class="switch" type="checkbox" data-action="auto" data-id="${escapeHtml(account.id)}" ${account.auto_main ? 'checked' : ''} />
        </label>
        <div class="row">
          <button class="btn btn-sm" type="button" data-action="edit" data-id="${escapeHtml(account.id)}">Editar</button>
        </div>
      </article>
    `);
    nodes.accountList.append(card);
  }
}

function fillAccountForm(account) {
  editingId = account.id;
  clearErrors();
  nodes.accountId.value = account.id;
  nodes.accountLabel.value = account.label ?? '';
  renderOwners();
  nodes.accountOwner.value = account.owner_id ?? '';
  nodes.accountForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetAccountForm() {
  editingId = null;
  keyEdit.clear();
  nodes.accountForm.reset();
  nodes.accountId.value = '';
  renderOwners();
  if (ctx?.profile?.id) nodes.accountOwner.value = ctx.profile.id;
  setError(nodes.accountError);
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
}

function uniqueSlug(label) {
  const base = slugify(label) || 'api';
  let slug = base;
  let index = 2;
  while (accounts.some((account) => account.slug === slug)) {
    slug = `${base.slice(0, 26)}-${index}`;
    index += 1;
  }
  return slug;
}

function uniqueSecretName(slug) {
  const base = `OH_KEY_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
  const used = new Set([...secrets.values()]);
  let name = base;
  let index = 2;
  while (used.has(name)) {
    name = `${base}_${index}`;
    index += 1;
  }
  return name;
}

async function refresh() {
  profiles = await loadProfiles();
  accounts = await loadAccounts();
  secrets = await loadAccountSecrets();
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
  renderUsers();
  renderOwners();
  renderAccounts();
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
    if (!fullName || !email || password.length < 6) {
      throw new Error('Completa nombre, correo y una contraseña de al menos 6 caracteres.');
    }
    await dbCreateUser({ email, password, full_name: fullName });
    nodes.userForm.reset();
    toast('Usuario creado.', { type: 'success' });
    await refresh();
  } catch (error) {
    setError(nodes.userError, friendlyError(error, 'No se pudo crear el usuario.'));
  } finally {
    nodes.userSubmit.disabled = false;
    nodes.userSubmit.textContent = 'Crear usuario';
  }
}

async function handleSaveAccount(event) {
  event.preventDefault();
  setError(nodes.accountError);
  nodes.accountSubmit.disabled = true;
  nodes.accountSubmit.textContent = 'Guardando…';
  try {
    const label = nodes.accountLabel.value.trim();
    const ownerId = nodes.accountOwner.value;
    if (!label) throw new Error('El nombre de la API es obligatorio.');
    if (!ownerId) throw new Error('Elige el usuario que usará esta API.');

    if (editingId) {
      const existing = accounts.find((account) => account.id === editingId);
      await dbUpdateAccount(editingId, {
        label,
        owner_id: ownerId,
        base_url: existing?.base_url || DEFAULT_OH_BASE,
      });
      toast('API actualizada.', { type: 'success' });
    } else {
      const slug = uniqueSlug(label);
      const secretName = uniqueSecretName(slug);
      await dbCreateAccount({
        label,
        slug,
        owner_id: ownerId,
        vault_secret_name: secretName,
        base_url: DEFAULT_OH_BASE,
        auto_main: false,
        is_active: true,
      });
      toast('API creada. Ahora guarda su clave.', { type: 'success' });
    }

    resetAccountForm();
    await refresh();
  } catch (error) {
    setError(nodes.accountError, friendlyError(error, 'No se pudo guardar la API.'));
  } finally {
    nodes.accountSubmit.disabled = false;
    nodes.accountSubmit.textContent = 'Guardar API';
  }
}

async function saveAccountKey(account, input, button) {
  const value = input.value.trim();
  if (!value) {
    toast('Pega la clave de OpenHands.', { type: 'error' });
    input.focus();
    return;
  }
  const secretName = secretNameOf(account);
  if (!secretName) {
    toast('Esta API no tiene nombre de clave. Edítala y guarda de nuevo.', { type: 'error' });
    return;
  }
  input.disabled = true;
  button.disabled = true;
  button.textContent = 'Guardando…';
  try {
    await dbSetSecret(secretName, value);
    keyEdit.delete(account.id);
    input.value = '';
    await refresh();
    toast('Clave guardada.', { type: 'success' });
  } catch (error) {
    input.disabled = false;
    button.disabled = false;
    button.textContent = 'Guardar clave';
    toast(friendlyError(error, 'No se pudo guardar la clave.'), { type: 'error' });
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
  if (button.dataset.action === 'edit') {
    fillAccountForm(account);
  } else if (button.dataset.action === 'repos') {
    await loadReposForAccount(account);
  } else if (button.dataset.action === 'change-key') {
    keyEdit.add(account.id);
    renderAccounts();
    focusKeyInput(account.id);
  } else if (button.dataset.action === 'cancel-key') {
    keyEdit.delete(account.id);
    renderAccounts();
  } else if (button.dataset.action === 'save-key') {
    const input = button.closest('.account-card')?.querySelector('input[data-action="key"]');
    if (input) await saveAccountKey(account, input, button);
  }
}

async function loadReposForAccount(account) {
  if (!keyStatus.get(account.id)) {
    toast('Guarda primero la clave de esta API.', { type: 'error' });
    return;
  }
  try {
    const client = new OhClient(account, createKeyLoader(account));
    const data = await client.gitRepositories();
    const items = data?.items ?? [];
    reposByAccount.set(account.id, items);
    renderAccounts();
    toast(
      items.length
        ? 'Repositorios cargados.'
        : 'Esta API no tiene repositorios. Conecta GitHub en OpenHands.',
      { type: items.length ? 'success' : 'error' },
    );
  } catch (error) {
    toast(friendlyError(error, 'No se pudieron cargar los repositorios.'), { type: 'error' });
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
    await dbUpdateAccount(account.id, { default_repository: value });
    toast(value ? 'Repositorio guardado.' : 'Repositorio quitado.', { type: 'success' });
    await refresh();
  } catch (error) {
    select.disabled = false;
    select.value = account.default_repository ?? '';
    toast(friendlyError(error, 'No se pudo guardar el repositorio.'), { type: 'error' });
  }
}

async function handleAutoChange(event) {
  const input = event.target.closest('input[data-action="auto"]');
  if (!input) return;
  const account = accounts.find((item) => item.id === input.dataset.id);
  if (!account) return;
  const next = input.checked;
  input.disabled = true;
  try {
    await dbUpdateAccount(account.id, { auto_main: next });
    toast(next ? 'Publicará directo en main.' : 'Publicará con Pull Request.', { type: 'success' });
    await refresh();
  } catch (error) {
    input.checked = !next;
    toast(friendlyError(error, 'No se pudo cambiar la publicación.'), { type: 'error' });
  } finally {
    input.disabled = false;
  }
}

function handleKeyEnter(event) {
  if (event.key !== 'Enter') return;
  const input = event.target.closest('input[data-action="key"]');
  if (!input) return;
  event.preventDefault();
  input.closest('.account-card')?.querySelector('button[data-action="save-key"]')?.click();
}

function bind() {
  nodes.userForm.addEventListener('submit', handleCreateUser);
  nodes.accountForm.addEventListener('submit', handleSaveAccount);
  nodes.accountReset.addEventListener('click', resetAccountForm);
  nodes.accountList.addEventListener('click', handleAccountAction);
  nodes.accountList.addEventListener('keydown', handleKeyEnter);
  nodes.accountsRefresh.addEventListener('click', async () => {
    nodes.accountsRefresh.disabled = true;
    try {
      await refresh();
      toast('Datos actualizados.', { type: 'success' });
    } catch (error) {
      toast(friendlyError(error, 'No se pudo actualizar.'), { type: 'error' });
    } finally {
      nodes.accountsRefresh.disabled = false;
    }
  });
  nodes.accountList.addEventListener('change', handleAutoChange);
  nodes.accountList.addEventListener('change', handleRepoChange);
  nodes.logout.addEventListener('click', async () => {
    await signOut();
    location.replace('login.html');
  });
  AUTH?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace('login.html');
  });
}

async function boot() {
  if (!AUTH) {
    document.body.innerHTML = '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar Supabase</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
    return;
  }
  try {
    ctx = await getAuthContext();
    if (!ctx) {
      location.replace('login.html');
      return;
    }
    if (!isSuperadmin(ctx.profile)) {
      document.body.innerHTML = `
        <div class="page-center">
          <div class="card fatal-card">
            <div class="auth-brand">MenutechIA</div>
            <h1>Esta página es privada</h1>
            <p class="muted">Solo la persona que administra la cuenta puede entrar aquí.</p>
            <a class="btn btn-primary" href="index.html">Volver al chat</a>
          </div>
        </div>`;
      return;
    }
    bind();
    resetAccountForm();
    await refresh();
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudo abrir Configuración</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa las migraciones de Supabase.'))}</p>
          <a class="btn btn-primary" href="login.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
