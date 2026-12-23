import {
  AUTH,
  DEFAULT_OH_BASE,
  GITHUB_SETTINGS_URL,
  OhClient,
  ROLE_LABELS,
  ROLE_OPTIONS,
  SUPABASE_USERS_URL,
  accountLabel,
  dbCreateAccount,
  dbCreateUser,
  dbSetSecret,
  dbUpdateAccount,
  dbUpdateRole,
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
  navRole: document.getElementById('nav-role'),
  logout: document.getElementById('logout'),
  userForm: document.getElementById('user-form'),
  userName: document.getElementById('user-name'),
  userEmail: document.getElementById('user-email'),
  userPassword: document.getElementById('user-password'),
  userRole: document.getElementById('user-role'),
  userSubmit: document.getElementById('user-submit'),
  userError: document.getElementById('user-error'),
  supabaseUsers: document.getElementById('supabase-users'),
  userList: document.getElementById('user-list'),
  accountForm: document.getElementById('account-form'),
  accountId: document.getElementById('account-id'),
  accountBase: document.getElementById('account-base'),
  accountLabel: document.getElementById('account-label'),
  accountSlug: document.getElementById('account-slug'),
  accountOwner: document.getElementById('account-owner'),
  accountGithub: document.getElementById('account-github'),
  accountRepo: document.getElementById('account-repo'),
  accountKey: document.getElementById('account-key'),
  accountAuto: document.getElementById('account-auto'),
  accountActive: document.getElementById('account-active'),
  accountSubmit: document.getElementById('account-submit'),
  accountReset: document.getElementById('account-reset'),
  accountError: document.getElementById('account-error'),
  accountList: document.getElementById('account-list'),
  loadRepos: document.getElementById('load-repos'),
  repoHint: document.getElementById('repo-hint'),
};

let ctx = null;
let profiles = [];
let accounts = [];
let secrets = new Map();
let keyStatus = new Map();
let editingId = null;
let repos = [];
let currentRepo = '';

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
  nodes.navRole.textContent = ROLE_LABELS[ctx?.profile?.role] ?? ctx?.profile?.role ?? '';
  nodes.supabaseUsers.href = SUPABASE_USERS_URL;
}

function renderUsers() {
  nodes.userList.innerHTML = '';
  if (!profiles.length) {
    nodes.userList.append(el('<p class="hint">Todavía no hay perfiles.</p>'));
    return;
  }

  for (const profile of profiles) {
    const isMe = profile.id === ctx.profile.id;
    const row = el(`
      <div class="user-row">
        <div class="user-main">
          <div class="user-name">${escapeHtml(profile.display_name || profile.email || 'Usuario')}${isMe ? ' · Tú' : ''}</div>
          <div class="user-sub">${escapeHtml(profile.email || '')}</div>
        </div>
      </div>
    `);
    const select = el('<select aria-label="Rol"></select>');
    select.dataset.profile = profile.id;
    for (const role of ROLE_OPTIONS) {
      const option = document.createElement('option');
      option.value = role;
      option.textContent = ROLE_LABELS[role];
      if (role === profile.role) option.selected = true;
      select.append(option);
    }
    select.disabled = isMe;
    select.addEventListener('change', async () => {
      select.disabled = true;
      const previous = profile.role;
      try {
        await dbUpdateRole(profile.id, select.value);
        toast(`Rol de ${profile.display_name || profile.email} actualizado.`, { type: 'success' });
        await refresh();
      } catch (error) {
        select.value = previous;
        toast(friendlyError(error, 'No se pudo cambiar el rol.'), { type: 'error' });
      } finally {
        select.disabled = isMe;
      }
    });
    row.append(select);
    nodes.userList.append(row);
  }
}

function renderOwners() {
  const selected = nodes.accountOwner.value;
  nodes.accountOwner.innerHTML = '';
  for (const profile of profiles) {
    if (profile.role === 'admin' && profile.id !== ctx?.profile?.id) continue;
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = `${profile.display_name || profile.email} · ${ROLE_LABELS[profile.role]}`;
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

function renderRepoOptions() {
  const selected = currentRepo || nodes.accountRepo.value;
  nodes.accountRepo.innerHTML = '';
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'Sin repositorio';
  nodes.accountRepo.append(empty);

  if (selected && !repos.some((repo) => repo.full_name === selected)) {
    const current = document.createElement('option');
    current.value = selected;
    current.textContent = selected;
    nodes.accountRepo.append(current);
  }
  for (const repo of repos) {
    const option = document.createElement('option');
    option.value = repo.full_name;
    option.textContent = `${repo.full_name}${repo.private ? ' · privado' : ''}`;
    nodes.accountRepo.append(option);
  }
  nodes.accountRepo.value = selected || '';
}

function renderAccounts() {
  nodes.accountList.innerHTML = '';
  if (!accounts.length) {
    nodes.accountList.append(el('<p class="hint">Todavía no hay cuentas de OpenHands.</p>'));
    return;
  }

  for (const account of accounts) {
    const owner = ownerOf(account, profiles);
    const hasKey = Boolean(keyStatus.get(account.id));
    const card = el(`
      <article class="account-card">
        <div class="account-top">
          <div>
            <div class="account-name">${escapeHtml(account.label || accountLabel(account))}</div>
            <div class="account-slug">${escapeHtml(accountLabel(account))}</div>
          </div>
          <div class="row">
            <span class="pill ${account.is_active ? 'is-ok' : 'is-error'}">${account.is_active ? 'Activa' : 'Inactiva'}</span>
            <span class="pill ${hasKey ? 'is-ok' : ''}">${hasKey ? 'Clave en Vault' : 'Sin clave'}</span>
          </div>
        </div>
        <div class="account-meta">
          <span><strong>Usuario:</strong> ${escapeHtml(owner?.display_name || owner?.email || 'Sin asignar')}</span>
          <span><strong>GitHub:</strong> ${escapeHtml(account.github_login || 'Sin definir')}</span>
          <span><strong>Repositorio:</strong> ${escapeHtml(account.default_repository || 'Sin definir')}</span>
          <span><strong>Publicación:</strong> ${account.auto_main ? 'directo en main' : 'Pull Request'}</span>
        </div>
        <div class="row">
          <button class="btn btn-sm" type="button" data-action="edit" data-id="${escapeHtml(account.id)}">Editar</button>
          <button class="btn btn-sm" type="button" data-action="test" data-id="${escapeHtml(account.id)}">Probar clave</button>
          <a class="btn btn-sm btn-ghost" href="${GITHUB_SETTINGS_URL}" target="_blank" rel="noopener">Abrir OpenHands</a>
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
  nodes.accountBase.value = account.base_url || DEFAULT_OH_BASE;
  nodes.accountLabel.value = account.label ?? '';
  nodes.accountSlug.value = accountLabel(account);
  nodes.accountSlug.readOnly = true;
  nodes.accountGithub.value = account.github_login ?? '';
  nodes.accountKey.value = '';
  nodes.accountAuto.checked = Boolean(account.auto_main);
  nodes.accountActive.checked = Boolean(account.is_active);
  currentRepo = account.default_repository ?? '';
  repos = [];
  renderRepoOptions();
  renderOwners();
  nodes.accountOwner.value = account.owner_id ?? '';
  nodes.repoHint.textContent = 'Pulsa “Cargar repositorios” para actualizar la lista.';
  nodes.accountForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetAccountForm() {
  editingId = null;
  currentRepo = '';
  repos = [];
  nodes.accountForm.reset();
  nodes.accountId.value = '';
  nodes.accountBase.value = DEFAULT_OH_BASE;
  nodes.accountSlug.readOnly = false;
  nodes.accountActive.checked = true;
  nodes.accountAuto.checked = false;
  nodes.accountKey.value = '';
  renderRepoOptions();
  renderOwners();
  if (ctx?.profile?.id) nodes.accountOwner.value = ctx.profile.id;
  nodes.repoHint.textContent = 'Escribe la clave y pulsa “Cargar repositorios”; después elige el repo y guarda.';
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

function secretNameFor(slug) {
  return `OH_KEY_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

async function fetchKey(accountId) {
  const { data, error } = await AUTH.rpc('mt_account_key', { p_account_id: accountId });
  if (error) throw error;
  if (!data) throw new Error('La cuenta no tiene clave configurada.');
  return data;
}

async function loadReposFor(account, keyOverride) {
  setError(nodes.accountError);
  nodes.loadRepos.disabled = true;
  nodes.loadRepos.textContent = 'Cargando…';
  try {
    let key = keyOverride;
    if (!key && account?.id) key = await fetchKey(account.id);
    if (!key) {
      throw new Error('Primero escribe o guarda la API key de esta cuenta.');
    }
    const client = new OhClient(
      { id: account?.id ?? 'new', base_url: account?.base_url || nodes.accountBase.value || DEFAULT_OH_BASE },
      async () => key,
    );
    const info = await client.gitInfo().catch(() => null);
    if (info?.login && !nodes.accountGithub.value.trim()) {
      nodes.accountGithub.value = info.login;
    }
    const data = await client.gitRepositories();
    repos = (data?.items ?? [])
      .slice()
      .sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)));
    renderRepoOptions();
    nodes.repoHint.textContent = repos.length
      ? `${repos.length} repositorios disponibles.`
      : 'GitHub no devolvió repositorios. Revisa la conexión en OpenHands.';
    if (!info?.login) {
      nodes.repoHint.textContent = 'GitHub no está conectado en esta cuenta. Ábrelo en OpenHands y vuelve a intentar.';
    }
  } catch (error) {
    nodes.repoHint.textContent = friendlyError(error, 'No se pudieron cargar los repositorios.');
    toast(nodes.repoHint.textContent, { type: 'error' });
  } finally {
    nodes.loadRepos.disabled = false;
    nodes.loadRepos.textContent = 'Cargar repositorios';
  }
}

async function testAccount(account) {
  try {
    const key = await fetchKey(account.id);
    const client = new OhClient(account, async () => key);
    const me = await client.usersMe();
    toast(`Clave válida${me?.email ? ` · ${me.email}` : ''}.`, { type: 'success' });
  } catch (error) {
    toast(friendlyError(error, 'La clave no funciona.'), { type: 'error' });
  }
}

async function refresh() {
  profiles = await loadProfiles();
  accounts = await loadAccounts();
  secrets = await loadAccountSecrets();
  const entries = await Promise.all(
    accounts.map(async (account) => {
      try {
        const { data, error } = await AUTH.rpc('mt_account_has_key', { p_account_id: account.id });
        return [account.id, error ? Boolean(secrets.get(account.id)) : Boolean(data)];
      } catch {
        return [account.id, Boolean(secrets.get(account.id))];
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
    const role = nodes.userRole.value;
    if (!fullName || !email || password.length < 6) {
      throw new Error('Completa nombre, correo y una contraseña de al menos 6 caracteres.');
    }
    await dbCreateUser({ email, password, full_name: fullName, role });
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
    const slug = editingId ? nodes.accountSlug.value.trim() : slugify(nodes.accountSlug.value);
    const ownerId = nodes.accountOwner.value;
    if (!label) throw new Error('El nombre visible es obligatorio.');
    if (!slug || !/^[a-z0-9][a-z0-9-]{1,30}$/.test(slug)) {
      throw new Error('El identificador debe tener entre 2 y 31 caracteres: minúsculas, números o guiones.');
    }
    if (!ownerId) throw new Error('Elige el usuario que verá esta cuenta.');
    if (!editingId && accounts.some((account) => accountLabel(account) === slug)) {
      throw new Error('Ya existe una cuenta con ese identificador.');
    }

    const basePayload = {
      label,
      owner_id: ownerId,
      github_login: nodes.accountGithub.value.trim() || null,
      default_repository: nodes.accountRepo.value || null,
      auto_main: nodes.accountAuto.checked,
      is_active: nodes.accountActive.checked,
      base_url: nodes.accountBase.value || DEFAULT_OH_BASE,
    };
    const secretName = editingId
      ? secrets.get(editingId) || secretNameFor(slug)
      : secretNameFor(slug);
    const key = nodes.accountKey.value.trim();

    if (key) {
      const probe = new OhClient(
        { id: editingId ?? 'new', base_url: nodes.accountBase.value || DEFAULT_OH_BASE },
        async () => key,
      );
      await probe.usersMe();
    }

    let saved;
    if (editingId) {
      saved = await dbUpdateAccount(editingId, { ...basePayload, vault_secret_name: secretName });
    } else {
      saved = await dbCreateAccount({ ...basePayload, slug, vault_secret_name: secretName });
    }

    if (key) {
      await dbSetSecret(secretName, key);
      if (!basePayload.github_login) {
        try {
          const probe = new OhClient(saved, async () => key);
          const info = await probe.gitInfo();
          if (info?.login) {
            saved = await dbUpdateAccount(saved.id, { github_login: info.login });
          }
        } catch {
          // La cuenta ya está guardada; GitHub se puede completar luego.
        }
      }
    }

    toast(editingId ? 'Cuenta actualizada.' : 'Cuenta creada.', { type: 'success' });
    resetAccountForm();
    await refresh();
  } catch (error) {
    setError(nodes.accountError, friendlyError(error, 'No se pudo guardar la cuenta.'));
  } finally {
    nodes.accountSubmit.disabled = false;
    nodes.accountSubmit.textContent = 'Guardar cuenta';
  }
}

async function handleAccountAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const account = accounts.find((item) => item.id === button.dataset.id);
  if (!account) return;
  if (button.dataset.action === 'edit') {
    fillAccountForm(account);
  } else if (button.dataset.action === 'test') {
    button.disabled = true;
    await testAccount(account);
    button.disabled = false;
  }
}

function bind() {
  nodes.userForm.addEventListener('submit', handleCreateUser);
  nodes.accountForm.addEventListener('submit', handleSaveAccount);
  nodes.accountReset.addEventListener('click', resetAccountForm);
  nodes.accountList.addEventListener('click', handleAccountAction);
  nodes.loadRepos.addEventListener('click', () => {
    const account = editingId ? accounts.find((item) => item.id === editingId) : null;
    loadReposFor(account, nodes.accountKey.value.trim() || null);
  });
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
            <h1>Solo para superadmin</h1>
            <p class="muted">Esta página configura usuarios, roles y claves.</p>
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
