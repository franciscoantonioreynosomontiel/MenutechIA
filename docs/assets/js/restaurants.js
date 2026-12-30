import {
  AUTH,
  el,
  escapeHtml,
  friendlyError,
  isSuperadmin,
  toast,
} from './core.js';

function canUseRestaurants(profile) {
  return isSuperadmin(profile) || (profile?.is_active !== false && profile.can_restaurants === true);
}

async function loadRestaurants() {
  const { data, error } = await AUTH.rpc('mt_restaurants_list');
  if (error) throw error;
  return data ?? [];
}

async function saveRestaurants(items, deleted = []) {
  const { error } = await AUTH.rpc('mt_restaurants_save', {
    p_items: items,
    p_deleted: deleted,
  });
  if (error) throw error;
}

const HOSTS = [
  { value: 'github', label: 'GitHub' },
  { value: 'cpanel', label: 'cPanel' },
  { value: 'otro', label: 'Otro' },
];

const ICONS = {
  store:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5h16v4M4 9v11h16V9M4 9h16"/><path d="M9 20v-6h6v6"/><path d="M8 5 7 9M16 5l1 9"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>',
};

const state = {
  ctx: null,
  rows: [],
  deleted: [],
  open: false,
  busy: false,
  dirty: false,
  serial: 0,
};

let nodes = {};

function icon(name) {
  return `<span class="ico">${ICONS[name] ?? ''}</span>`;
}

function blankRow() {
  state.serial += 1;
  return {
    key: `new-${state.serial}`,
    id: null,
    name: '',
    host: 'github',
    host_name: '',
    host_user: '',
    host_password: '',
    link: '',
    website: '',
    notes: '',
  };
}

function isBlank(row) {
  return !['name', 'link', 'website', 'notes', 'host_name', 'host_user', 'host_password']
    .some((field) => String(row[field] ?? '').trim());
}

function rowFromRecord(record) {
  return {
    key: record.id,
    id: record.id,
    name: record.name ?? '',
    host: HOSTS.some((item) => item.value === record.host) ? record.host : 'github',
    host_name: record.host_name ?? '',
    host_user: record.host_user ?? '',
    host_password: record.host_password ?? '',
    link: record.link ?? '',
    website: record.website ?? '',
    notes: record.notes ?? '',
  };
}

function ensureBlankRow() {
  const last = state.rows[state.rows.length - 1];
  if (!last || !isBlank(last) || last.id) state.rows.push(blankRow());
}

function hasContent() {
  return state.rows.some((row) => !isBlank(row));
}

function updateSaveState() {
  if (!nodes.save) return;
  const urgent = state.dirty && hasContent();
  nodes.save.disabled = state.busy || !state.dirty;
  nodes.save.classList.toggle('is-urgent', urgent && !state.busy);
}

function hostOptions(current) {
  return HOSTS
    .map((item) => `<option value="${item.value}" ${item.value === current ? 'selected' : ''}>${item.label}</option>`)
    .join('');
}

function rowHtml(row) {
  const key = escapeHtml(row.key);
  const removable = Boolean(row.id) || !isBlank(row);
  const main = `
    <tr class="rest-row" data-row="${key}">
      <td><input data-row="${key}" data-field="name" value="${escapeHtml(row.name)}" maxlength="120" autocomplete="off" /></td>
      <td><select data-row="${key}" data-field="host">${hostOptions(row.host)}</select></td>
      <td><input data-row="${key}" data-field="link" value="${escapeHtml(row.link)}" maxlength="500" autocomplete="off" /></td>
      <td><input data-row="${key}" data-field="website" value="${escapeHtml(row.website)}" maxlength="300" autocomplete="off" /></td>
      <td><input data-row="${key}" data-field="notes" value="${escapeHtml(row.notes)}" maxlength="500" autocomplete="off" /></td>
      <td class="rest-cell-action">
        ${removable ? `<button class="rest-row-remove" type="button" data-remove="${key}" aria-label="Eliminar restaurante" title="Eliminar">${icon('trash')}</button>` : ''}
      </td>
    </tr>`;
  if (row.host !== 'otro') return main;
  return `${main}
    <tr class="rest-extra" data-extra="${key}">
      <td></td>
      <td colspan="5">
        <div class="rest-extra-grid">
          <label class="field">
            <span>Host</span>
            <input data-row="${key}" data-field="host_name" value="${escapeHtml(row.host_name)}" maxlength="200" autocomplete="off" />
          </label>
          <label class="field">
            <span>Usuario</span>
            <input data-row="${key}" data-field="host_user" value="${escapeHtml(row.host_user)}" maxlength="200" autocomplete="off" />
          </label>
          <label class="field">
            <span>Contraseña</span>
            <input data-row="${key}" data-field="host_password" type="password" value="${escapeHtml(row.host_password)}" maxlength="500" autocomplete="new-password" />
          </label>
        </div>
      </td>
    </tr>`;
}

function renderRows() {
  if (!nodes.body) return;
  ensureBlankRow();
  nodes.body.innerHTML = state.rows.map(rowHtml).join('');
  updateSaveState();
}

function rowByKey(key) {
  return state.rows.find((row) => row.key === key) ?? null;
}

function markDirty() {
  state.dirty = true;
  updateSaveState();
}

function handleInput(event) {
  const input = event.target.closest('[data-row][data-field]');
  if (!input) return;
  const row = rowByKey(input.dataset.row);
  if (!row) return;
  row[input.dataset.field] = input.value;
  if (!row.id && row.key === state.rows[state.rows.length - 1]?.key) {
    state.rows.push(blankRow());
    nodes.body.insertAdjacentHTML('beforeend', rowHtml(state.rows[state.rows.length - 1]));
  }
  markDirty();
}

function handleChange(event) {
  const select = event.target.closest('select[data-field="host"]');
  if (!select) return;
  const row = rowByKey(select.dataset.row);
  if (!row) return;
  row.host = select.value;
  markDirty();
  renderRows();
  const next = nodes.body.querySelector(`select[data-row="${CSS.escape(row.key)}"][data-field="host"]`);
  next?.focus();
}

function handleRemove(event) {
  const button = event.target.closest('[data-remove]');
  if (!button) return;
  const row = rowByKey(button.dataset.remove);
  if (!row) return;
  if (row.id) state.deleted.push(row.id);
  state.rows = state.rows.filter((item) => item.key !== row.key);
  ensureBlankRow();
  markDirty();
  renderRows();
}

async function reload() {
  const records = await loadRestaurants();
  state.rows = records.map(rowFromRecord);
  state.deleted = [];
  state.dirty = false;
  renderRows();
}

async function save(event) {
  event.preventDefault();
  if (state.busy) return;
  const items = state.rows.filter((row) => !isBlank(row));
  const missingName = items.some((row) => !String(row.name ?? '').trim());
  if (missingName) {
    toast('Falta el nombre de un restaurante.', { type: 'error' });
    return;
  }
  if (!items.length && !state.deleted.length) return;

  state.busy = true;
  nodes.save.disabled = true;
  nodes.save.classList.remove('is-urgent');
  nodes.save.textContent = 'Guardando…';
  try {
    await saveRestaurants(
      items.map((row) => ({
        id: row.id,
        name: row.name.trim(),
        host: row.host,
        host_name: row.host === 'otro' ? row.host_name.trim() : '',
        host_user: row.host === 'otro' ? row.host_user.trim() : '',
        host_password: row.host === 'otro' ? row.host_password : '',
        link: row.link.trim(),
        website: row.website.trim(),
        notes: row.notes.trim(),
      })),
      state.deleted,
    );
    await reload();
    toast('Restaurantes guardados.', { type: 'success' });
  } catch (error) {
    toast(friendlyError(error, 'No se pudieron guardar los restaurantes.'), { type: 'error' });
  } finally {
    state.busy = false;
    nodes.save.textContent = 'Guardar';
    updateSaveState();
  }
}

function setOpen(open) {
  const wasOpen = state.open;
  state.open = open;
  nodes.root.classList.toggle('is-open', open);
  nodes.tab.setAttribute('aria-expanded', String(open));
  if (open && !wasOpen && !state.dirty && !state.busy) {
    reload().catch((error) => {
      toast(friendlyError(error, 'No se pudieron cargar los restaurantes.'), { type: 'error' });
    });
  }
}

function shellHtml() {
  return `
    <div class="rest-panel" id="rest-panel">
      <button class="rest-tab" type="button" aria-expanded="false" aria-controls="rest-surface">
        <span class="rest-tab-icon">${icon('store')}</span>
        <span class="rest-tab-label">Restaurantes</span>
        <span class="rest-tab-chev">${icon('chevron')}</span>
      </button>
      <section class="rest-surface" id="rest-surface" aria-label="Restaurantes">
        <header class="rest-head">
          <h2>Restaurantes</h2>
          <button class="icon-btn rest-close" type="button" aria-label="Cerrar">×</button>
        </header>
        <div class="rest-scroll">
          <table class="rest-table">
            <colgroup>
              <col class="rest-col-name" />
              <col class="rest-col-host" />
              <col class="rest-col-link" />
              <col class="rest-col-site" />
              <col class="rest-col-notes" />
              <col class="rest-col-action" />
            </colgroup>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Host</th>
                <th>Link</th>
                <th>Website</th>
                <th>Comentarios</th>
                <th><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
        <footer class="rest-foot">
          <button class="rest-save" type="submit" disabled>Guardar</button>
        </footer>
      </section>
    </div>`;
}

export async function mountRestaurants({ ctx }) {
  if (!canUseRestaurants(ctx?.profile)) return;

  state.ctx = ctx;
  const root = el(shellHtml());
  document.body.append(root);

  nodes = {
    root,
    tab: root.querySelector('.rest-tab'),
    close: root.querySelector('.rest-close'),
    surface: root.querySelector('.rest-surface'),
    body: root.querySelector('tbody'),
    save: root.querySelector('.rest-save'),
  };

  nodes.tab.addEventListener('click', () => setOpen(!state.open));
  nodes.close.addEventListener('click', () => setOpen(false));
  nodes.body.addEventListener('input', handleInput);
  nodes.body.addEventListener('change', handleChange);
  nodes.body.addEventListener('click', handleRemove);
  nodes.save.addEventListener('click', save);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.open) setOpen(false);
  });

  renderRows();
}
