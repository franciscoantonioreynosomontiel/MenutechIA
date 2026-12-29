import {
  dbCreateIdea,
  dbCreateObjective,
  dbDeleteIdea,
  dbDeleteObjective,
  dbSetAssigneeStatus,
  el,
  escapeHtml,
  friendlyError,
  isAdmin,
  isMonitor,
  isSuperadmin,
  loadIdeas,
  loadObjectiveAssignees,
  loadObjectives,
  loadProfiles,
  roleOf,
  toast,
} from './core.js';
import { formatDate, relativeTime } from './util.js';

const ICONS = {
  target:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
  bulb:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.4 10.9c.6.4.9 1.1.9 1.8V16h5v-.3c0-.7.3-1.4.9-1.8A6 6 0 0 0 12 3Z"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  undo:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h9a7 7 0 0 1 0 14h-2"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>',
  send:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12 20 4l-8 16-2-6-6-2Z"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
  link:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg>',
  x:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  eye:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
  layers:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/></svg>',
};

const GROUPS = [
  { key: 'pendiente', label: 'Pendientes', icon: 'clock' },
  { key: 'en_revision', label: 'En revisión', icon: 'eye' },
  { key: 'completado', label: 'Finalizados', icon: 'check' },
];

const STATUS_LABEL = {
  pendiente: 'Pendiente',
  en_revision: 'En revisión',
  completado: 'Completado',
};

const state = {
  ctx: null,
  mode: 'chat',
  objectives: [],
  assignees: [],
  profiles: [],
  ideas: [],
  devTab: null,
  ideaAuthor: 'all',
  selected: new Set(),
  busy: false,
  refreshing: false,
  signature: '',
  rendered: false,
  timer: null,
  rootObjectives: null,
  rootIdeas: null,
  open: { objectives: false, ideas: false },
};

/* ------------------------------------------------------------------ */
/* Utilidades de interfaz                                              */
/* ------------------------------------------------------------------ */

function icon(name, extra = '') {
  return `<span class="ico ${extra}">${ICONS[name] ?? ''}</span>`;
}

function me() {
  return state.ctx?.profile?.id;
}

function isDev() {
  return roleOf(state.ctx?.profile) === 'dev';
}

function canCreate() {
  return isSuperadmin(state.ctx?.profile);
}

function canViewTeam() {
  return isSuperadmin(state.ctx?.profile) || isAdmin(state.ctx?.profile) || isMonitor(state.ctx?.profile);
}

function canWriteIdeas() {
  return !isMonitor(state.ctx?.profile);
}

function profileById(id) {
  return state.profiles.find((profile) => profile.id === id) ?? null;
}

function profileName(id) {
  const profile = profileById(id);
  return profile?.display_name || profile?.email || 'Equipo';
}

function firstName(value) {
  return String(value ?? '').split(/\s+/)[0] || 'Equipo';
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

function avatarHtml(profileId, extra = '') {
  const name = profileName(profileId);
  return `<span class="avatar av-${colorOf(name)} ${extra}">${escapeHtml(initialsOf(name))}</span>`;
}

function devProfiles() {
  return state.profiles
    .filter((profile) => profile.role === 'dev')
    .sort((a, b) => profileName(a.id).localeCompare(profileName(b.id), 'es'));
}

function ensureDevTab() {
  const devs = devProfiles();
  if (!devs.length) {
    state.devTab = null;
    return;
  }
  if (!devs.some((profile) => profile.id === state.devTab)) state.devTab = devs[0].id;
}

function targetDevId() {
  return canViewTeam() ? state.devTab : me();
}

function objectiveById(id) {
  return state.objectives.find((objective) => objective.id === id) ?? null;
}

function rowFor(objectiveId, profileId) {
  return state.assignees.find(
    (row) => row.objective_id === objectiveId && row.profile_id === profileId,
  ) ?? null;
}

function entriesFor(profileId) {
  return state.objectives
    .map((objective) => ({ objective, row: rowFor(objective.id, profileId) }))
    .filter((entry) => entry.row)
    .sort((a, b) => String(b.objective.created_at).localeCompare(String(a.objective.created_at)));
}

function repoLabel(url) {
  const clean = String(url ?? '').replace(/\/+$/, '').replace(/\.git$/i, '');
  const last = clean.split('/').filter(Boolean).pop();
  return last || 'Repositorio';
}

function repoHref(url) {
  const value = String(url ?? '').trim();
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value}`;
}

function setBusy(value) {
  state.busy = value;
}

function burstAt(anchor) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = anchor?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 180;
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
  let layer = document.querySelector('.confetti-layer');
  if (!layer) {
    layer = el('<div class="confetti-layer" aria-hidden="true"></div>');
    document.body.append(layer);
  }
  const colors = ['#f97316', '#fb923c', '#15803d', '#facc15', '#ea580c', '#22c55e'];
  for (let index = 0; index < 18; index += 1) {
    const piece = el('<span class="confetti"></span>');
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[index % colors.length];
    piece.style.setProperty('--dx', `${(Math.random() - 0.5) * 200}px`);
    piece.style.setProperty('--dy', `${-50 - Math.random() * 130}px`);
    piece.style.setProperty('--rot', `${Math.random() * 540 - 270}deg`);
    piece.style.animationDelay = `${Math.random() * 80}ms`;
    layer.append(piece);
    window.setTimeout(() => piece.remove(), 1500);
  }
}

/* ------------------------------------------------------------------ */
/* Estructura de los paneles                                           */
/* ------------------------------------------------------------------ */

function shell(kind) {
  const objectives = kind === 'objectives';
  return `
    <section class="sidepanel sidepanel-${kind}" data-kind="${kind}">
      <button class="panel-tab" type="button" data-toggle="${kind}" aria-expanded="false">
        <span class="panel-tab-icon">${icon(objectives ? 'target' : 'bulb')}</span>
        <span class="panel-tab-label">${objectives ? 'Objetivos' : 'Ideas'}</span>
        <span class="panel-tab-chev">${icon('chevron')}</span>
      </button>
      <div class="panel-surface">
        <header class="panel-head">
          <div class="panel-head-title">
            <span class="panel-head-ico">${icon(objectives ? 'target' : 'bulb')}</span>
            <h2>${objectives ? 'Objetivos' : 'Ideas'}</h2>
          </div>
          <button class="icon-btn panel-close" type="button" data-close="${kind}" aria-label="Cerrar">
            ${icon('x')}
          </button>
        </header>
        <div class="panel-scroll">
          <div data-slot="compose"></div>
          <div data-slot="tabs"></div>
          <div data-slot="list"></div>
        </div>
      </div>
    </section>`;
}

function slot(root, name) {
  return root?.querySelector(`[data-slot="${name}"]`) ?? null;
}

function updateScrim() {
  const open = state.open.objectives || state.open.ideas;
  document.body.classList.toggle('panels-open', open);
}

function setOpen(kind, open) {
  if (state.mode === 'monitor') return;
  state.open[kind] = open;
  const root = kind === 'objectives' ? state.rootObjectives : state.rootIdeas;
  if (!root) return;
  const section = root.querySelector('.sidepanel');
  const tab = root.querySelector('.panel-tab');
  section?.classList.toggle('is-open', open);
  root.classList.toggle('is-open', open);
  tab?.setAttribute('aria-expanded', String(open));
  updateScrim();
}

/* ------------------------------------------------------------------ */
/* Objetivos                                                           */
/* ------------------------------------------------------------------ */

function composerHtml() {
  const devs = devProfiles();
  if (!devs.length) return '';
  const chips = devs
    .map(
      (profile) => `
        <button class="assignee-chip ${state.selected.has(profile.id) ? 'is-selected' : ''}" type="button"
          data-chip="${escapeHtml(profile.id)}" aria-pressed="${state.selected.has(profile.id)}">
          ${avatarHtml(profile.id)}
          <span>${escapeHtml(firstName(profileName(profile.id)))}</span>
          <span class="chip-check">${icon('check')}</span>
        </button>`,
    )
    .join('');
  return `
    <form class="obj-compose" data-form="objective">
      <label class="sr-only" for="obj-new-title">Nuevo objetivo</label>
      <input id="obj-new-title" data-input="objective-title" maxlength="200" placeholder="Nuevo objetivo" autocomplete="off" />
      <label class="sr-only" for="obj-new-repo">Enlace del repositorio</label>
      <div class="obj-compose-repo">
        ${icon('link')}
        <input id="obj-new-repo" data-input="objective-repo" maxlength="500" placeholder="Enlace del repositorio (opcional)" autocomplete="off" />
      </div>
      <div class="assignee-picker" role="group" aria-label="Asignar a">${chips}</div>
      <button class="obj-compose-send" type="submit" aria-label="Crear objetivo">${icon('plus')}</button>
    </form>`;
}

function captureObjectiveDraft(root) {
  return {
    title: root?.querySelector('[data-input="objective-title"]')?.value ?? '',
    repo: root?.querySelector('[data-input="objective-repo"]')?.value ?? '',
  };
}

function restoreObjectiveDraft(root, draft) {
  const title = root?.querySelector('[data-input="objective-title"]');
  const repo = root?.querySelector('[data-input="objective-repo"]');
  if (title) title.value = draft?.title ?? '';
  if (repo) repo.value = draft?.repo ?? '';
}

function devTabsHtml() {
  const devs = devProfiles();
  if (!devs.length) return '';
  const tabs = devs
    .map((profile) => {
      const active = profile.id === state.devTab;
      return `
        <button class="dev-tab ${active ? 'is-active' : ''}" type="button" data-dev="${escapeHtml(profile.id)}"
          aria-pressed="${active}">
          ${avatarHtml(profile.id, 'mini')}
          <span class="dev-tab-name">${escapeHtml(firstName(profileName(profile.id)))}</span>
          <span class="dev-dot ${profile.is_active === false ? 'is-off' : 'is-on'}"></span>
        </button>`;
    })
    .join('');
  return `<div class="dev-tabs" role="tablist">${tabs}</div>`;
}

function devFocusHtml(profileId) {
  if (!profileId) return '';
  const profile = profileById(profileId);
  const active = profile?.is_active !== false;
  return `
    <div class="dev-focus">
      ${avatarHtml(profileId)}
      <div class="dev-focus-main">
        <span class="dev-focus-name">${escapeHtml(profileName(profileId))}</span>
        <span class="dev-focus-state ${active ? 'is-on' : 'is-off'}">
          <span class="dev-dot ${active ? 'is-on' : 'is-off'}"></span>${active ? 'Conectado' : 'Desconectado'}
        </span>
      </div>
    </div>`;
}

function objectiveActions(entry, profileId) {
  const { objective, row } = entry;
  const id = escapeHtml(objective.id);
  if (canCreate()) {
    const buttons = [];
    if (row.status !== 'completado') {
      buttons.push(`<button class="obj-act is-ok" type="button" data-act="approve" data-objective="${id}" data-profile="${escapeHtml(profileId)}" title="Aprobar">${icon('check')}</button>`);
    }
    if (row.status === 'en_revision') {
      buttons.push(`<button class="obj-act" type="button" data-act="return" data-objective="${id}" data-profile="${escapeHtml(profileId)}" title="Devolver">${icon('undo')}</button>`);
    }
    buttons.push(`<button class="obj-act is-danger" type="button" data-act="delete" data-objective="${id}" title="Eliminar">${icon('trash')}</button>`);
    return `<div class="obj-actions">${buttons.join('')}</div>`;
  }
  if (isDev()) {
    if (row.status === 'pendiente') {
      return `<div class="obj-actions"><button class="obj-cta" type="button" data-act="submit" data-objective="${id}">${icon('send')}Enviar a revisión</button></div>`;
    }
    if (row.status === 'en_revision') {
      return `<div class="obj-actions"><span class="obj-wait">${icon('eye')}En revisión</span></div>`;
    }
  }
  return '';
}

function stamp(value) {
  return state.mode === 'monitor' ? formatDate(value) : relativeTime(value);
}

function objectiveCard(entry, profileId) {
  const { objective, row } = entry;
  const status = row.status ?? 'pendiente';
  const done = status === 'completado';
  const repo = objective.repository_url
    ? `<a class="obj-repo" href="${escapeHtml(repoHref(objective.repository_url))}" target="_blank" rel="noopener noreferrer">
         ${icon('link')}<span>${escapeHtml(repoLabel(objective.repository_url))}</span>
       </a>`
    : '';
  const submitted = row.submitted_at && status !== 'pendiente'
    ? `<span class="obj-meta-line">${icon('send')}${escapeHtml(stamp(row.submitted_at))}</span>`
    : '';
  const approved = row.reviewed_at && done
    ? `<span class="obj-meta-line is-ok">${icon('check')}${escapeHtml(stamp(row.reviewed_at))}</span>`
    : '';
  return `
    <article class="obj-item status-${status} ${done ? 'is-done' : ''}" data-objective="${escapeHtml(objective.id)}">
      <span class="obj-status status-${status}">${escapeHtml(STATUS_LABEL[status] ?? '')}</span>
      <p class="obj-item-title"><span>${escapeHtml(objective.title)}</span></p>
      <div class="obj-meta">
        <span class="obj-meta-line">${icon('clock')}${escapeHtml(formatDate(objective.created_at))}</span>
        ${submitted}
        ${approved}
        ${repo}
      </div>
      ${objectiveActions(entry, profileId)}
    </article>`;
}

function objectiveListHtml() {
  const profileId = targetDevId();
  if (!profileId) {
    return `<div class="panel-empty">${icon('target')}</div>`;
  }
  const entries = entriesFor(profileId);
  const focus = canViewTeam() ? devFocusHtml(profileId) : '';
  if (!entries.length) {
    return `${focus}<div class="panel-empty">${icon('layers')}</div>`;
  }
  const groups = GROUPS.map((group) => {
    const items = entries.filter((entry) => entry.row.status === group.key);
    if (!items.length) return '';
    return `
      <section class="obj-group">
        <h3 class="obj-group-title">${icon(group.icon)}${group.label}</h3>
        <div class="obj-group-list">${items.map((entry) => objectiveCard(entry, profileId)).join('')}</div>
      </section>`;
  }).join('');
  return `${focus}<div class="obj-groups">${groups}</div>`;
}

function renderObjectives() {
  const root = state.rootObjectives;
  if (!root) return;
  const compose = slot(root, 'compose');
  const tabs = slot(root, 'tabs');
  const list = slot(root, 'list');
  if (!compose || !tabs || !list) return;

  const devIds = new Set(devProfiles().map((profile) => profile.id));
  for (const id of [...state.selected]) {
    if (!devIds.has(id)) state.selected.delete(id);
  }
  const draft = captureObjectiveDraft(root);
  compose.innerHTML = canCreate() ? composerHtml() : '';
  tabs.innerHTML = canViewTeam() ? devTabsHtml() : '';
  list.innerHTML = objectiveListHtml();
  restoreObjectiveDraft(root, draft);
}

/* ------------------------------------------------------------------ */
/* Ideas                                                               */
/* ------------------------------------------------------------------ */

function ideaComposerHtml() {
  if (!canWriteIdeas()) return '';
  return `
    <form class="idea-compose" data-form="idea">
      <label class="sr-only" for="idea-new-body">Nueva idea</label>
      <textarea id="idea-new-body" data-input="idea-body" rows="2" maxlength="500" placeholder="Escribe una idea"></textarea>
      <button class="obj-compose-send" type="submit" aria-label="Enviar idea">${icon('send')}</button>
    </form>`;
}

function ideaAuthors() {
  const authors = new Map();
  for (const idea of state.ideas) {
    if (!authors.has(idea.author_id)) authors.set(idea.author_id, idea.author_id);
  }
  return [...authors.keys()].sort((a, b) => profileName(a).localeCompare(profileName(b), 'es'));
}

function ideaFilterHtml() {
  const authors = ideaAuthors();
  if (state.ideaAuthor !== 'all' && !authors.includes(state.ideaAuthor)) state.ideaAuthor = 'all';
  if (!authors.length) return '';
  const options = [
    `<option value="all" ${state.ideaAuthor === 'all' ? 'selected' : ''}>Todas las ideas</option>`,
    ...authors.map(
      (id) => `<option value="${escapeHtml(id)}" ${state.ideaAuthor === id ? 'selected' : ''}>${escapeHtml(profileName(id))}</option>`,
    ),
  ].join('');
  return `<div class="idea-filter">${icon('bulb')}<select data-input="idea-author" aria-label="Filtrar por autor">${options}</select></div>`;
}

function ideaCard(idea) {
  const own = idea.author_id === me();
  const canDelete = isSuperadmin(state.ctx?.profile) || (own && idea.status === 'nueva');
  const status = idea.status === 'objetivo'
    ? '<span class="idea-state is-goal">Objetivo</span>'
    : idea.status === 'descartada'
      ? '<span class="idea-state">Descartada</span>'
      : '';
  const remove = canDelete
    ? `<button class="icon-btn danger" type="button" data-act="delete-idea" data-idea="${escapeHtml(idea.id)}" aria-label="Eliminar idea">${icon('trash')}</button>`
    : '';
  return `
    <article class="idea-item ${idea.status === 'objetivo' ? 'is-goal' : ''}">
      <p class="idea-text">${escapeHtml(idea.body)}</p>
      <footer class="idea-foot">
        <span class="idea-author">${avatarHtml(idea.author_id, 'mini')}<span>${escapeHtml(profileName(idea.author_id))}</span></span>
        ${status}
        <span class="idea-time">${escapeHtml(relativeTime(idea.created_at))}</span>
        ${remove}
      </footer>
    </article>`;
}

function ideaListHtml() {
  const ideas = state.ideas.filter(
    (idea) => state.ideaAuthor === 'all' || idea.author_id === state.ideaAuthor,
  );
  if (!ideas.length) return `<div class="panel-empty">${icon('bulb')}</div>`;
  return `<div class="idea-list">${ideas.map(ideaCard).join('')}</div>`;
}

function renderIdeas() {
  const root = state.rootIdeas;
  if (!root) return;
  const compose = slot(root, 'compose');
  const tabs = slot(root, 'tabs');
  const list = slot(root, 'list');
  if (!compose || !tabs || !list) return;
  const body = root.querySelector('[data-input="idea-body"]');
  const draft = body?.value ?? '';
  compose.innerHTML = ideaComposerHtml();
  tabs.innerHTML = ideaFilterHtml();
  list.innerHTML = ideaListHtml();
  const nextBody = root.querySelector('[data-input="idea-body"]');
  if (nextBody) nextBody.value = draft;
}

/* ------------------------------------------------------------------ */
/* Datos                                                               */
/* ------------------------------------------------------------------ */

async function fetchData() {
  const monitor = isMonitor(state.ctx.profile);
  const [objectives, assignees, profiles, ideas] = await Promise.all([
    loadObjectives(),
    loadObjectiveAssignees(),
    loadProfiles(),
    monitor ? Promise.resolve([]) : loadIdeas(),
  ]);
  state.objectives = objectives;
  state.assignees = assignees;
  state.profiles = profiles;
  state.ideas = ideas;
  ensureDevTab();
}

function render() {
  renderObjectives();
  renderIdeas();
}

async function refresh({ silent = false } = {}) {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    await fetchData();
    const signature = JSON.stringify([
      state.objectives,
      state.assignees,
      state.profiles,
      state.ideas,
    ]);
    if (state.rendered && signature === state.signature) return;
    state.signature = signature;
    state.rendered = true;
    render();
  } catch (error) {
    if (!silent) {
      toast(friendlyError(error, 'No se pudieron cargar los paneles.'), { type: 'error' });
    }
  } finally {
    state.refreshing = false;
  }
}

/* ------------------------------------------------------------------ */
/* Acciones                                                            */
/* ------------------------------------------------------------------ */

async function changeStatus(objectiveId, profileId, status, anchor) {
  if (state.busy) return;
  setBusy(true);
  try {
    await dbSetAssigneeStatus(objectiveId, profileId, status);
    if (status === 'completado') burstAt(anchor);
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo cambiar el estado.'), { type: 'error' });
  } finally {
    setBusy(false);
  }
}

async function removeObjective(id) {
  if (!window.confirm('¿Eliminar este objetivo?')) return;
  try {
    await dbDeleteObjective(id);
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo eliminar el objetivo.'), { type: 'error' });
  }
}

async function removeIdea(id) {
  if (!window.confirm('¿Eliminar esta idea?')) return;
  try {
    await dbDeleteIdea(id);
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo eliminar la idea.'), { type: 'error' });
  }
}

async function createObjective(form) {
  if (!canCreate() || state.busy) return;
  const title = form.querySelector('[data-input="objective-title"]')?.value.trim() ?? '';
  const repo = form.querySelector('[data-input="objective-repo"]')?.value.trim() ?? '';
  if (!title) {
    form.querySelector('[data-input="objective-title"]')?.focus();
    return;
  }
  if (!state.selected.size) {
    toast('Elige al menos una persona.', { type: 'info' });
    return;
  }
  const button = form.querySelector('.obj-compose-send');
  button.disabled = true;
  setBusy(true);
  try {
    await dbCreateObjective({
      title,
      assignees: [...state.selected],
      repositoryUrl: repo || null,
    });
    state.selected.clear();
    for (const input of form.querySelectorAll('[data-input="objective-title"], [data-input="objective-repo"]')) {
      input.value = '';
    }
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo crear el objetivo.'), { type: 'error' });
  } finally {
    button.disabled = false;
    setBusy(false);
  }
}

async function createIdea(form) {
  const input = form.querySelector('[data-input="idea-body"]');
  const body = input?.value.trim() ?? '';
  if (!body || state.busy) return;
  const button = form.querySelector('.obj-compose-send');
  button.disabled = true;
  setBusy(true);
  try {
    await dbCreateIdea(body);
    input.value = '';
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo enviar la idea.'), { type: 'error' });
  } finally {
    button.disabled = false;
    setBusy(false);
  }
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function bindObjectives(root) {
  root.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-toggle]');
    if (toggle) {
      setOpen('objectives', !state.open.objectives);
      return;
    }
    const close = event.target.closest('[data-close]');
    if (close) {
      setOpen('objectives', false);
      return;
    }
    const chip = event.target.closest('[data-chip]');
    if (chip) {
      const id = chip.dataset.chip;
      if (state.selected.has(id)) state.selected.delete(id);
      else state.selected.add(id);
      chip.classList.toggle('is-selected', state.selected.has(id));
      chip.setAttribute('aria-pressed', String(state.selected.has(id)));
      return;
    }
    const tab = event.target.closest('[data-dev]');
    if (tab) {
      state.devTab = tab.dataset.dev;
      renderObjectives();
      return;
    }
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const objectiveId = button.dataset.objective;
    const profileId = button.dataset.profile;
    const card = button.closest('.obj-item');
    if (button.dataset.act === 'submit') changeStatus(objectiveId, me(), 'en_revision', card);
    if (button.dataset.act === 'approve') changeStatus(objectiveId, profileId, 'completado', card);
    if (button.dataset.act === 'return') changeStatus(objectiveId, profileId, 'pendiente', card);
    if (button.dataset.act === 'delete') removeObjective(objectiveId);
  });

  root.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-form="objective"]');
    if (!form) return;
    event.preventDefault();
    createObjective(form);
  });
}

function bindIdeas(root) {
  root.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-toggle]');
    if (toggle) {
      setOpen('ideas', !state.open.ideas);
      return;
    }
    const close = event.target.closest('[data-close]');
    if (close) {
      setOpen('ideas', false);
      return;
    }
    const button = event.target.closest('[data-act="delete-idea"]');
    if (button) removeIdea(button.dataset.idea);
  });

  root.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-form="idea"]');
    if (!form) return;
    event.preventDefault();
    createIdea(form);
  });

  root.addEventListener('change', (event) => {
    const select = event.target.closest('[data-input="idea-author"]');
    if (!select) return;
    state.ideaAuthor = select.value || 'all';
    renderIdeas();
  });
}

function startPolling() {
  window.addEventListener('focus', () => refresh({ silent: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh({ silent: true });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (state.open.objectives) setOpen('objectives', false);
    if (state.open.ideas) setOpen('ideas', false);
  });
  const tick = () => {
    if (document.visibilityState === 'visible') refresh({ silent: true });
  };
  state.timer = window.setInterval(tick, 20000);
  window.addEventListener('beforeunload', () => clearInterval(state.timer));
}

/* ------------------------------------------------------------------ */
/* Arranque                                                            */
/* ------------------------------------------------------------------ */

export async function mountPanels({
  ctx,
  mode = 'chat',
  objectivesRoot = document.getElementById('objectives-root'),
  ideasRoot = document.getElementById('ideas-root'),
} = {}) {
  state.ctx = ctx;
  state.mode = mode;
  state.rootObjectives = objectivesRoot;
  state.rootIdeas = ideasRoot;

  if (state.rootObjectives) {
    state.rootObjectives.innerHTML = shell('objectives');
    bindObjectives(state.rootObjectives);
    state.rootObjectives.querySelector('.sidepanel')?.classList.toggle('is-monitor', mode === 'monitor');
  }
  if (state.rootIdeas) {
    state.rootIdeas.innerHTML = shell('ideas');
    bindIdeas(state.rootIdeas);
  }

  if (mode === 'monitor') {
    state.open.objectives = true;
    state.rootObjectives?.querySelector('.sidepanel')?.classList.add('is-open');
    state.rootObjectives?.classList.add('is-open');
    state.rootObjectives?.querySelector('.panel-tab')?.classList.add('hidden');
    state.rootObjectives?.querySelector('.panel-close')?.classList.add('hidden');
  } else {
    setOpen('objectives', false);
    setOpen('ideas', false);
  }

  await refresh();
  startPolling();
}
