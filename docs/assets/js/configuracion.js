import {
  AUTH,
  OhClient,
  accountLabel,
  cleanBrandText,
  confirmAction,
  createKeyLoader,
  dbCreateAccount,
  dbCreateUser,
  dbDeleteUser,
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
  userRole: document.getElementById('user-role'),
  userSubmit: document.getElementById('user-submit'),
  userError: document.getElementById('user-error'),
  userList: document.getElementById('user-list'),
  accountList: document.getElementById('account-list'),
  accountsRefresh: document.getElementById('accounts-refresh'),
};

let ctx = null;
let profiles = [];
let accounts = [];
let secrets = new Map();
let keyStatus = new Map();
const reposByAccount = new Map();
const keyEdit = new Set();

function setError(node, message = '') {
  node.textContent = message;
  node.classList.toggle('hidden', !message);
}

function renderNav() {
  nodes.navEmail.textContent = ctx?.profile?.email ?? '';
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

function orderedAccounts() {
  return [...accounts].sort((a, b) => {
    if (isMainAccount(a) !== isMainAccount(b)) return isMainAccount(a) ? -1 : 1;
    return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
  });
}

function devOwnerIds() {
  return new Set(profiles.filter((profile) => profile.role === 'dev').map((profile) => profile.id));
}

function visibleAccounts() {
  const owners = devOwnerIds();
  return orderedAccounts().filter((account) => isMainAccount(account) || owners.has(account.owner_id));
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

function newCard({ label, base, ownerId }) {
  const slug = nextSlug(base);
  return dbCreateAccount({
    label,
    slug,
    owner_id: ownerId,
    vault_secret_name: `menutech-${slug}`,
  });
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
      label: 'Principal',
      base: 'principal',
      ownerId: ctx.profile.id,
    });
    if (created) accounts.push(created);
  } catch {
    // Si ya existe una cuenta principal oculta, se resolverá al recargar.
  }
}

async function ensureDevCards() {
  const owners = new Set(accounts.map((account) => account.owner_id));
  for (const profile of profiles) {
    if (profile.role !== 'dev' || owners.has(profile.id)) continue;
    try {
      const created = await createCardFor(profile);
      if (created) accounts.push(created);
    } catch {
      // La ficha se puede completar más tarde desde Configuración.
    }
  }
}

function ownerName(profile) {
  return cleanBrandText(profile?.display_name || profile?.email || 'Usuario');
}

function displayOwner(account) {
  if (!isMainAccount(account) && account.owner_id === ctx?.profile?.id) return null;
  return ownerOf(account, profiles);
}

function assignedApiNames(profileId) {
  return accounts
    .filter((account) => account.owner_id === profileId && (isMainAccount(account) || profileId !== ctx?.profile?.id))
    .map((account) => cleanBrandText(account.label || accountLabel(account)));
}

function ownerOptions(account) {
  if (isMainAccount(account)) {
    const owner = displayOwner(account);
    return `<option value="${escapeHtml(account.owner_id ?? '')}" selected>${escapeHtml(owner ? ownerName(owner) : 'Tú')}</option>`;
  }

  const current = account.owner_id === ctx?.profile?.id ? '' : account.owner_id;
  const options = ['<option value="">Sin asignar</option>'];
  for (const profile of profiles) {
    if (profile.role !== 'dev') continue;
    options.push(
      `<option value="${escapeHtml(profile.id)}" ${profile.id === current ? 'selected' : ''}>${escapeHtml(ownerName(profile))}</option>`,
    );
  }
  if (current && !profiles.some((profile) => profile.id === current && profile.role === 'dev')) {
    const profile = profiles.find((item) => item.id === current);
    if (profile) options.push(`<option value="${escapeHtml(profile.id)}" selected>${escapeHtml(ownerName(profile))}</option>`);
  }
  return options.join('');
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

function renderUsers() {
  nodes.userList.innerHTML = '';
  if (!profiles.length) {
    nodes.userList.append(el('<p class="hint">Todavía no hay usuarios.</p>'));
    return;
  }

  for (const profile of profiles) {
    const id = escapeHtml(profile.id);
    const isMe = profile.id === ctx.profile.id;
    const manageable = canManageProfile(profile);
    const editable = isMe || manageable;
    const active = profile.is_active !== false;
    const apis = assignedApiNames(profile.id);
    const role = profile.role ?? 'dev';

    const row = el(`
      <div class="user-row" data-user="${id}">
        <div class="user-main">
          <div class="user-name">
            ${escapeHtml(profileName(profile))}${isMe ? ' · Tú' : ''}
            <span class="pill">${escapeHtml(roleLabel(role))}</span>
            ${active ? '' : '<span class="pill is-error">Desconectado</span>'}
          </div>
          <div class="user-sub">${escapeHtml(profile.email || '')}</div>
        </div>
        <span class="user-api">${apis.length ? `Cuenta: ${escapeHtml(apis.join(', '))}` : 'Sin cuenta'}</span>
        <div class="user-actions">
          <select data-action="role" data-id="${id}" aria-label="Rol" ${isMe || role === 'superadmin' ? 'disabled' : ''}>
            ${roleOptions(role)}
          </select>
          ${editable ? `<button class="btn btn-sm btn-ghost" type="button" data-action="edit" data-id="${id}">Editar</button>` : ''}
          ${manageable ? `
            <button class="btn btn-sm btn-ghost" type="button" data-action="toggle" data-id="${id}">${active ? 'Desconectar' : 'Conectar'}</button>
            <button class="btn btn-sm btn-danger" type="button" data-action="delete" data-id="${id}">Eliminar</button>
          ` : ''}
        </div>
        ${editable ? userEditor(profile) : ''}
      </div>
    `);
    nodes.userList.append(row);
  }
}

function findProfile(id) {
  return profiles.find((profile) => profile.id === id) ?? null;
}

function editorFor(id) {
  return [...nodes.userList.querySelectorAll('.user-editor')].find((node) => node.dataset.editor === id) ?? null;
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

function accountStatus(account, hasKey) {
  if (!hasKey) return { label: 'Falta clave', className: 'is-warn' };
  return { label: 'Lista', className: 'is-ok' };
}

function repoBlock(account, hasKey) {
  if (!hasKey) return '<p class="hint">Guarda la clave para cargar los repositorios.</p>';
  return `
    <div class="repo-row">
      <label class="repo-field">
        <span>Repositorio por defecto</span>
        <select data-action="repo" data-id="${escapeHtml(account.id)}">${repoOptions(account)}</select>
      </label>
      <button class="btn btn-sm" type="button" data-action="repos" data-id="${escapeHtml(account.id)}">Cargar repositorios</button>
    </div>`;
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
  const list = visibleAccounts();
  if (!list.length) {
    nodes.accountList.append(el('<p class="hint">No hay cuentas.</p>'));
    return;
  }

  for (const account of list) {
    const main = isMainAccount(account);
    const owner = displayOwner(account);
    const hasKey = Boolean(keyStatus.get(account.id));
    const status = accountStatus(account, hasKey);

    const card = el(`
      <article class="account-card ${main ? 'is-main' : ''}">
        <div class="account-top">
          <div>
            <div class="account-name">
              ${escapeHtml(cleanBrandText(account.label || accountLabel(account)))}
              ${main ? '<span class="pill is-ok">Principal</span>' : ''}
            </div>
            <div class="account-owner">Usuario: ${escapeHtml(owner ? ownerName(owner) : 'Sin asignar')}</div>
          </div>
          <span class="pill ${status.className}">${status.label}</span>
        </div>

        <div class="account-fields">
          <label class="field">
            <span>Nombre de la tarjeta</span>
            <input data-action="label" data-id="${escapeHtml(account.id)}" value="${escapeHtml(account.label ?? '')}" maxlength="80" autocomplete="off" />
          </label>
          <label class="field">
            <span>Usuario</span>
            <select data-action="owner" data-id="${escapeHtml(account.id)}" ${main ? 'disabled' : ''}>
              ${ownerOptions(account)}
            </select>
          </label>
          <label class="field">
            <span>Cuenta de repositorios</span>
            <input data-action="github" data-id="${escapeHtml(account.id)}" value="${escapeHtml(account.github_login || '')}" placeholder="@usuario" autocomplete="off" />
          </label>
        </div>

        ${keyBlock(account, hasKey, keyEdit.has(account.id))}
        ${repoBlock(account, hasKey)}

        <label class="switch-field">
          <span class="switch-text">
            <span class="switch-title">Publicar directo en la rama principal</span>
            <span class="hint">Si está activo, los cambios se suben directo a la rama principal.</span>
          </span>
          <input class="switch" type="checkbox" data-action="auto" data-id="${escapeHtml(account.id)}" ${account.auto_main ? 'checked' : ''} />
        </label>
      </article>
    `);
    nodes.accountList.append(card);
  }
}

async function refresh() {
  profiles = await loadProfiles();
  accounts = await loadAccounts();
  await ensureMainCard();
  await ensureDevCards();
  if (profiles.some((profile) => profile.role === 'dev' && !accounts.some((account) => account.owner_id === profile.id))) {
    accounts = await loadAccounts();
  }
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
    const role = nodes.userRole.value || 'dev';
    if (!fullName || !email || password.length < 6) {
      throw new Error('Completa nombre, correo y una contraseña de al menos 6 caracteres.');
    }
    const created = await dbCreateUser({ email, password, full_name: fullName, role });
    if (role === 'dev' && created?.id) {
      try {
        await createCardFor({ id: created.id, display_name: fullName, email });
        accounts = await loadAccounts();
      } catch {
        toast('Usuario creado. Completa su tarjeta abajo.', { type: 'info' });
      }
    }
    nodes.userForm.reset();
    nodes.userRole.value = 'dev';
    toast('Usuario creado.', { type: 'success' });
    await refresh();
  } catch (error) {
    setError(nodes.userError, friendlyError(error, 'No se pudo crear el usuario.'));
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
    await refresh();
  } catch (error) {
    select.disabled = false;
    select.value = profile.role;
    toast(friendlyError(error, 'No se pudo cambiar el rol.'), { type: 'error' });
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
    toast(friendlyError(error, 'No se pudo actualizar el usuario.'), { type: 'error' });
  }
}

async function handleUserAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const profile = findProfile(button.dataset.id);
  if (!profile) return;
  const action = button.dataset.action;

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
      toast(friendlyError(error, 'No se pudo cambiar la conexión.'), { type: 'error' });
    }
    return;
  }

  if (action === 'delete') {
    if (!confirmAction(`¿Eliminar a ${profileName(profile)}? Esta acción no se puede deshacer.`)) return;
    button.disabled = true;
    try {
      await dbDeleteUser(profile.id);
      toast('Usuario eliminado.', { type: 'success' });
      await refresh();
    } catch (error) {
      button.disabled = false;
      toast(friendlyError(error, 'No se pudo eliminar el usuario.'), { type: 'error' });
    }
  }
}

function handleUserChange(event) {
  if (event.target.closest('select[data-action="role"]')) handleRoleChange(event);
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
  if (button.dataset.action === 'repos') {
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
    toast('Guarda primero la clave de esta cuenta.', { type: 'error' });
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
        : 'Esta cuenta no tiene repositorios. Revisa su conexión.',
      { type: items.length ? 'success' : 'error' },
    );
  } catch (error) {
    toast(friendlyError(error, 'No se pudieron cargar los repositorios.'), { type: 'error' });
  }
}

async function handleOwnerChange(event) {
  const select = event.target.closest('select[data-action="owner"]');
  if (!select || select.disabled) return;
  const account = accounts.find((item) => item.id === select.dataset.id);
  if (!account) return;
  const ownerId = select.value || ctx.profile.id;
  if (ownerId === account.owner_id) return;
  select.disabled = true;
  try {
    await dbUpdateAccount(account.id, { owner_id: ownerId });
    toast(select.value ? 'Usuario actualizado.' : 'Cuenta sin asignar.', { type: 'success' });
    await refresh();
  } catch (error) {
    select.disabled = false;
    toast(friendlyError(error, 'No se pudo asignar el usuario.'), { type: 'error' });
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
    await dbUpdateAccount(account.id, { label: value });
    toast('Tarjeta actualizada.', { type: 'success' });
    await refresh();
  } catch (error) {
    input.disabled = false;
    input.value = account.label ?? '';
    toast(friendlyError(error, 'No se pudo actualizar la tarjeta.'), { type: 'error' });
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
    await dbUpdateAccount(account.id, { github_login: value });
    toast('Cuenta de repositorios guardada.', { type: 'success' });
    await refresh();
  } catch (error) {
    input.disabled = false;
    input.value = account.github_login ?? '';
    toast(friendlyError(error, 'No se pudo guardar la cuenta de repositorios.'), { type: 'error' });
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
    toast(value ? 'Repositorio guardado.' : 'Repositorio por defecto quitado.', { type: 'success' });
    await refresh();
  } catch (error) {
    select.disabled = false;
    select.value = account.default_repository ?? '';
    toast(friendlyError(error, 'No se pudo guardar el repositorio.'), { type: 'error' });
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
    await dbUpdateAccount(account.id, { auto_main: next });
    toast(next ? 'Publicará directo en la rama principal.' : 'Publicará con una propuesta de cambios.', { type: 'success' });
    await refresh();
  } catch (error) {
    input.checked = !next;
    toast(friendlyError(error, 'No se pudo cambiar la publicación.'), { type: 'error' });
  } finally {
    input.disabled = false;
  }
}

function handleAccountChange(event) {
  if (event.target.closest('select[data-action="owner"]')) {
    handleOwnerChange(event);
  } else if (event.target.closest('input[data-action="label"]')) {
    handleLabelChange(event);
  } else if (event.target.closest('input[data-action="github"]')) {
    handleGithubChange(event);
  } else if (event.target.closest('select[data-action="repo"]')) {
    handleRepoChange(event);
  } else if (event.target.closest('input[data-action="auto"]')) {
    handleAutoChange(event);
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
  nodes.userList.addEventListener('click', handleUserAction);
  nodes.userList.addEventListener('change', handleUserChange);
  nodes.accountList.addEventListener('click', handleAccountAction);
  nodes.accountList.addEventListener('change', handleAccountChange);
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
    document.body.innerHTML = '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar la conexión interna</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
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
    await refresh();
  } catch (error) {
    document.body.innerHTML = `
      <div class="page-center">
        <div class="card fatal-card">
          <div class="auth-brand">MenutechIA</div>
          <h1>No se pudo abrir Configuración</h1>
          <p class="muted">${escapeHtml(friendlyError(error, 'Revisa la configuración interna.'))}</p>
          <a class="btn btn-primary" href="login.html">Volver a entrar</a>
        </div>
      </div>`;
  }
}

boot();
