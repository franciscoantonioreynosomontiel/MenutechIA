import {
  AUTH,
  dbCreateIdea,
  dbCreateObjective,
  dbDeleteIdea,
  dbDeleteObjective,
  dbDiscardIdea,
  dbSetAssigneeStatus,
  el,
  escapeHtml,
  friendlyError,
  getAuthContext,
  isMonitor,
  isSuperadmin,
  loadIdeas,
  loadObjectiveAssignees,
  loadObjectiveEvents,
  loadObjectives,
  loadProfiles,
  relativeTime,
  roleOf,
  signOut,
  toast,
} from './core.js';
import { formatDate } from './util.js';

const ICONS = {
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  eye:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>',
  undo:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h9a7 7 0 0 1 0 14h-2"/></svg>',
  arrow:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  spark:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  target:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg>',
  send:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12 20 4l-8 16-2-6-6-2Z"/></svg>',
};

function icon(name, className = '') {
  return `<span class="ico ${className}">${ICONS[name] ?? ''}</span>`;
}

const STATUS_META = {
  pendiente: { label: 'Pendiente', icon: 'clock' },
  en_revision: { label: 'En revisión', icon: 'eye' },
  completado: { label: 'Completado', icon: 'check' },
};

const COLUMNS = [
  { key: 'pendiente', label: 'Pendiente', icon: 'clock' },
  { key: 'en_revision', label: 'En revisión', icon: 'eye' },
  { key: 'completado', label: 'Completado', icon: 'check' },
];

const state = {
  ctx: null,
  profiles: [],
  objectives: [],
  assignees: [],
  events: [],
  ideas: [],
  selected: new Set(),
  pendingIdea: null,
  busy: false,
  refreshing: false,
  initialized: false,
  rendered: false,
  signature: '',
  lastStatuses: new Map(),
  celebrated: new Set(),
  timer: null,
};

const nodes = {
  navEmail: document.getElementById('nav-email'),
  navChat: document.getElementById('nav-chat'),
  navConfig: document.getElementById('nav-config'),
  logout: document.getElementById('logout'),
  title: document.getElementById('obj-title'),
  heroPills: document.getElementById('obj-hero-pills'),
  ring: document.getElementById('obj-ring'),
  ringValue: document.getElementById('ring-value'),
  ringPercent: document.getElementById('ring-percent'),
  ringIcon: document.getElementById('ring-icon'),
  stats: document.getElementById('obj-stats'),
  composer: document.getElementById('objective-composer'),
  form: document.getElementById('objective-form'),
  titleInput: document.getElementById('objective-title'),
  submit: document.getElementById('objective-submit'),
  picker: document.getElementById('assignee-picker'),
  error: document.getElementById('objective-error'),
  origin: document.getElementById('idea-origin'),
  originText: document.getElementById('idea-origin-text'),
  originClear: document.getElementById('idea-origin-clear'),
  ideasCard: document.getElementById('ideas-card'),
  ideasIcon: document.getElementById('ideas-icon'),
  ideasCount: document.getElementById('ideas-count'),
  ideaForm: document.getElementById('idea-form'),
  ideaInput: document.getElementById('idea-input'),
  ideaSubmit: document.getElementById('idea-submit'),
  ideasList: document.getElementById('ideas-list'),
  boardSection: document.getElementById('board-section'),
  boardTitle: document.getElementById('board-title'),
  boardCount: document.getElementById('board-count'),
  board: document.getElementById('board'),
  reportSection: document.getElementById('report-section'),
  reportPeople: document.getElementById('report-people'),
  reportIcon: document.getElementById('report-icon'),
  reportCount: document.getElementById('report-count'),
  reportBody: document.getElementById('report-body'),
  timelineIcon: document.getElementById('timeline-icon'),
  timeline: document.getElementById('timeline'),
};

const me = () => state.ctx?.profile?.id;
const isDev = () => roleOf(state.ctx?.profile) === 'dev';

function profileById(id) {
  return state.profiles.find((profile) => profile.id === id) ?? null;
}

function profileName(id) {
  const profile = profileById(id);
  return profile?.display_name || profile?.email || 'Equipo';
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
  return state.profiles.filter((profile) => profile.role === 'dev' && profile.is_active !== false);
}

function objectiveById(id) {
  return state.objectives.find((objective) => objective.id === id) ?? null;
}

function assigneesFor(objectiveId) {
  return state.assignees.filter((row) => row.objective_id === objectiveId);
}

function myRow(objectiveId) {
  return state.assignees.find(
    (row) => row.objective_id === objectiveId && row.profile_id === me(),
  ) ?? null;
}

function effectiveStatus(objective) {
  if (isDev()) return myRow(objective.id)?.status ?? objective.status;
  return objective.status;
}

function visibleObjectives() {
  if (!isDev()) return state.objectives;
  return state.objectives.filter((objective) => Boolean(myRow(objective.id)));
}

function statusPill(status) {
  const meta = STATUS_META[status] ?? STATUS_META.pendiente;
  return `<span class="pill status-pill status-${status}">${icon(meta.icon)}${meta.label}</span>`;
}

function setError(message = '') {
  nodes.error.textContent = message;
  nodes.error.classList.toggle('hidden', !message);
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} d ${rest} h` : `${days} d`;
}

/* ------------------------------------------------------------------ */
/* Cabecera y resumen                                                  */
/* ------------------------------------------------------------------ */

function renderChrome() {
  const profile = state.ctx.profile;
  const monitor = isMonitor(profile);
  nodes.navEmail.textContent = profile.email ?? '';
  nodes.navConfig.classList.toggle('hidden', !isSuperadmin(profile));
  nodes.navChat.classList.toggle('hidden', monitor);
  const title = monitor ? 'Reporte' : isDev() ? 'Mis objetivos' : 'Objetivos';
  nodes.title.textContent = title;
  document.title = `${title} · MenutechIA`;
  nodes.boardTitle.textContent = isDev() ? 'Mis objetivos' : 'Objetivos';
}

function summary() {
  const objectives = visibleObjectives();
  const total = objectives.length;
  const mine = state.assignees.filter((row) => row.profile_id === me());
  const counts = { pendiente: 0, en_revision: 0, completado: 0 };

  if (isDev()) {
    for (const row of mine) {
      if (counts[row.status] !== undefined) counts[row.status] += 1;
    }
  } else {
    for (const objective of objectives) {
      if (counts[objective.status] !== undefined) counts[objective.status] += 1;
    }
  }
  return { total, ...counts };
}

function renderHero() {
  const data = summary();
  const percent = data.total ? Math.round((data.completado / data.total) * 100) : 0;
  const circumference = 2 * Math.PI * 50;
  nodes.ringValue.style.strokeDasharray = String(circumference);
  nodes.ringValue.style.strokeDashoffset = String(circumference * (1 - percent / 100));
  nodes.ringPercent.textContent = `${percent}%`;
  nodes.ringIcon.innerHTML = data.total && percent === 100 ? icon('check') : icon('target');
  nodes.ring.classList.toggle('is-complete', Boolean(data.total) && percent === 100);
  nodes.heroPills.innerHTML = `
    <span class="pill is-ok">${icon('check')}${data.completado}</span>
    <span class="pill is-warn">${icon('eye')}${data.en_revision}</span>
    <span class="pill">${icon('clock')}${data.pendiente}</span>
  `;
}

function renderStats() {
  const data = summary();
  const tiles = [
    { key: 'total', label: 'Objetivos', value: data.total, icon: 'target' },
    { key: 'pendiente', label: 'Pendientes', value: data.pendiente, icon: 'clock' },
    { key: 'en_revision', label: 'En revisión', value: data.en_revision, icon: 'eye' },
    { key: 'completado', label: 'Completados', value: data.completado, icon: 'check' },
  ];
  nodes.stats.innerHTML = tiles
    .map(
      (tile, index) => `
      <article class="stat-tile is-${tile.key}" style="animation-delay:${index * 60}ms">
        <span class="stat-ico">${icon(tile.icon)}</span>
        <span class="stat-value">${tile.value}</span>
        <span class="stat-label">${tile.label}</span>
      </article>`,
    )
    .join('');
}

/* ------------------------------------------------------------------ */
/* Crear objetivos (superadmin)                                        */
/* ------------------------------------------------------------------ */

function renderComposer() {
  const show = isSuperadmin(state.ctx.profile);
  nodes.composer.classList.toggle('hidden', !show);
  if (!show) return;

  const devs = devProfiles();
  for (const id of [...state.selected]) {
    if (!devs.some((profile) => profile.id === id)) state.selected.delete(id);
  }

  nodes.picker.innerHTML = devs.length
    ? devs
        .map((profile) => {
          const selected = state.selected.has(profile.id);
          return `
            <button class="assignee-chip ${selected ? 'is-selected' : ''}" type="button"
              data-assignee="${escapeHtml(profile.id)}" aria-pressed="${selected}">
              ${avatarHtml(profile.id)}
              <span class="assignee-name">${escapeHtml(profileName(profile.id))}</span>
              <span class="chip-check">${icon('check')}</span>
            </button>`;
        })
        .join('')
    : `<span class="empty-inline">${icon('target')}Sin devs</span>`;

  nodes.origin.classList.toggle('hidden', !state.pendingIdea);
  nodes.originText.textContent = state.pendingIdea?.body ?? '';
  updateComposerState();
}

function updateComposerState() {
  if (!isSuperadmin(state.ctx?.profile)) return;
  nodes.submit.disabled =
    state.busy || !nodes.titleInput.value.trim() || state.selected.size === 0;
}

async function createObjective(event) {
  event.preventDefault();
  const title = nodes.titleInput.value.trim();
  const assignees = [...state.selected];
  if (!title || !assignees.length || state.busy) return;

  state.busy = true;
  setError();
  updateComposerState();
  try {
    const id = await dbCreateObjective({
      title,
      assignees,
      ideaId: state.pendingIdea?.id ?? null,
    });
    nodes.titleInput.value = '';
    state.selected.clear();
    state.pendingIdea = null;
    await refresh({ silent: true });
    highlightObjective(id);
    burstAt(nodes.submit);
  } catch (error) {
    setError(friendlyError(error, 'No se pudo crear el objetivo.'));
  } finally {
    state.busy = false;
    updateComposerState();
  }
}

/* ------------------------------------------------------------------ */
/* Ideas                                                               */
/* ------------------------------------------------------------------ */

function renderIdeas() {
  if (isMonitor(state.ctx.profile)) {
    nodes.ideasCard.classList.add('hidden');
    return;
  }
  nodes.ideasCard.classList.remove('hidden');
  const ideas = state.ideas.filter((idea) => idea.status !== 'descartada');
  nodes.ideasCount.textContent = String(ideas.length);
  if (!ideas.length) {
    nodes.ideasList.innerHTML = `<div class="empty-state">${icon('spark')}<span>Sin ideas</span></div>`;
    return;
  }
  nodes.ideasList.innerHTML = ideas
    .map((idea, index) => {
      const author = profileName(idea.author_id);
      const mine = idea.author_id === me();
      const converted = idea.status === 'objetivo';
      const actions = [];
      if (isSuperadmin(state.ctx.profile) && !converted) {
        actions.push(
          `<button class="icon-btn accent" type="button" data-action="convert" data-idea="${escapeHtml(idea.id)}" aria-label="Convertir en objetivo">${icon('arrow')}</button>`,
          `<button class="icon-btn" type="button" data-action="discard" data-idea="${escapeHtml(idea.id)}" aria-label="Descartar">${icon('x')}</button>`,
        );
      }
      if (converted && idea.objective_id) {
        actions.push(
          `<button class="icon-btn ok" type="button" data-action="goto-objective" data-objective="${escapeHtml(idea.objective_id)}" aria-label="Ver objetivo">${icon('check')}</button>`,
        );
      }
      if (mine || isSuperadmin(state.ctx.profile)) {
        actions.push(
          `<button class="icon-btn danger" type="button" data-action="delete-idea" data-idea="${escapeHtml(idea.id)}" aria-label="Eliminar idea">${icon('trash')}</button>`,
        );
      }
      return `
        <article class="idea-card ${converted ? 'is-converted' : ''}" style="animation-delay:${Math.min(index, 8) * 45}ms">
          <p class="idea-body">${escapeHtml(idea.body)}</p>
          <div class="idea-foot">
            <span class="idea-author">${avatarHtml(idea.author_id, 'mini')}<span>${escapeHtml(author)}</span></span>
            <span class="idea-time">${escapeHtml(relativeTime(idea.created_at))}</span>
            <span class="idea-actions">${actions.join('')}</span>
          </div>
        </article>`;
    })
    .join('');
}

async function createIdea(event) {
  event.preventDefault();
  const body = nodes.ideaInput.value.trim();
  if (!body || state.busy) return;
  state.busy = true;
  nodes.ideaSubmit.disabled = true;
  try {
    await dbCreateIdea(body, me());
    nodes.ideaInput.value = '';
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo guardar la idea.'), { type: 'error' });
  } finally {
    state.busy = false;
    nodes.ideaSubmit.disabled = false;
  }
}

function startConvert(idea) {
  if (!isSuperadmin(state.ctx.profile)) return;
  state.pendingIdea = idea;
  nodes.titleInput.value = idea.body.slice(0, 200);
  nodes.origin.classList.remove('hidden');
  nodes.originText.textContent = idea.body;
  updateComposerState();
  nodes.composer.scrollIntoView({ behavior: 'smooth', block: 'center' });
  window.setTimeout(() => nodes.titleInput.focus(), 260);
}

function clearOrigin() {
  state.pendingIdea = null;
  nodes.origin.classList.add('hidden');
  updateComposerState();
}

/* ------------------------------------------------------------------ */
/* Tablero                                                             */
/* ------------------------------------------------------------------ */

function personChip(row, objective) {
  const superadmin = isSuperadmin(state.ctx.profile);
  const isMe = row.profile_id === me();
  const meta = STATUS_META[row.status] ?? STATUS_META.pendiente;
  const actions = [];
  if (superadmin) {
    if (row.status === 'completado') {
      actions.push(
        `<button class="icon-btn" type="button" data-action="return" data-objective="${escapeHtml(objective.id)}" data-profile="${escapeHtml(row.profile_id)}" aria-label="Devolver a pendiente">${icon('undo')}</button>`,
      );
    } else {
      actions.push(
        `<button class="icon-btn ok" type="button" data-action="approve" data-objective="${escapeHtml(objective.id)}" data-profile="${escapeHtml(row.profile_id)}" aria-label="Aprobar">${icon('check')}</button>`,
      );
    }
  }
  return `
    <span class="person-chip status-${row.status} ${isMe ? 'is-me' : ''}">
      ${avatarHtml(row.profile_id)}
      <span class="person-name">${escapeHtml(profileName(row.profile_id))}</span>
      <span class="person-state" title="${meta.label}">${icon(meta.icon)}</span>
      ${actions.join('')}
    </span>`;
}

function devActions(objective) {
  const row = myRow(objective.id);
  if (!row) return '';
  if (row.status === 'pendiente') {
    return `
      <button class="obj-cta" type="button" data-action="submit" data-objective="${escapeHtml(objective.id)}">
        ${icon('check')}<span>Enviar a revisión</span>
      </button>`;
  }
  if (row.status === 'en_revision') {
    return `
      <div class="review-line">
        <span class="review-pulse">${icon('eye')}<span>En revisión</span></span>
        <button class="icon-btn" type="button" data-action="reopen" data-objective="${escapeHtml(objective.id)}" aria-label="Volver a pendiente">${icon('undo')}</button>
      </div>`;
  }
  return `<div class="done-line">${icon('check')}<span>Completado</span></div>`;
}

function objectiveCard(objective) {
  const rows = assigneesFor(objective.id);
  const status = effectiveStatus(objective);
  const done = status === 'completado';
  const completed = rows.filter((row) => row.status === 'completado').length;
  const own = isDev() ? myRow(objective.id) : null;
  const percent = isDev()
    ? own?.status === 'completado' ? 100 : own?.status === 'en_revision' ? 50 : 0
    : rows.length ? Math.round((completed / rows.length) * 100) : 0;
  const superadmin = isSuperadmin(state.ctx.profile);
  return `
    <article class="obj-card status-${status} ${done ? 'is-done' : ''}" data-objective="${escapeHtml(objective.id)}">
      <div class="obj-card-top">
        <span class="obj-state">${icon(STATUS_META[status]?.icon ?? 'target')}</span>
        <h3 class="obj-title"><span>${escapeHtml(objective.title)}</span></h3>
        ${superadmin ? `<button class="icon-btn danger obj-delete" type="button" data-action="delete-objective" data-objective="${escapeHtml(objective.id)}" aria-label="Eliminar objetivo">${icon('trash')}</button>` : ''}
      </div>
      <div class="obj-people">${rows.map((row) => personChip(row, objective)).join('')}</div>
      <div class="obj-progress" title="${isDev() ? (own?.status ?? 'pendiente') : `${completed}/${rows.length}`}"><span style="width:${percent}%"></span></div>
      <div class="obj-card-foot">
        <span class="obj-date">${escapeHtml(formatDate(objective.created_at))}</span>
        ${isDev() ? devActions(objective) : ''}
      </div>
    </article>`;
}

function renderBoard() {
  if (isMonitor(state.ctx.profile)) {
    nodes.boardSection.classList.add('hidden');
    return;
  }
  nodes.boardSection.classList.remove('hidden');
  const objectives = visibleObjectives();
  nodes.boardCount.textContent = String(objectives.length);

  nodes.board.innerHTML = COLUMNS.map((column) => {
    const items = objectives
      .filter((objective) => effectiveStatus(objective) === column.key)
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));
    return `
      <section class="board-col is-${column.key}">
        <header class="board-col-head">
          <span class="board-col-title">${icon(column.icon)}${column.label}</span>
          <span class="count-pill">${items.length}</span>
        </header>
        <div class="board-list">
          ${items.length ? items.map(objectiveCard).join('') : `<div class="empty-col">${icon(column.icon)}</div>`}
        </div>
      </section>`;
  }).join('');
}

/* ------------------------------------------------------------------ */
/* Reporte (monitor)                                                   */
/* ------------------------------------------------------------------ */

function reportRecords() {
  return state.assignees
    .map((row) => ({ row, objective: objectiveById(row.objective_id) }))
    .filter((item) => item.objective)
    .sort((a, b) => {
      const left = a.row.reviewed_at || a.row.submitted_at || a.row.updated_at || '';
      const right = b.row.reviewed_at || b.row.submitted_at || b.row.updated_at || '';
      return String(right).localeCompare(String(left));
    });
}

function renderReport() {
  if (!isMonitor(state.ctx.profile)) {
    nodes.reportSection.classList.add('hidden');
    return;
  }
  nodes.reportSection.classList.remove('hidden');

  const people = new Map();
  for (const { row, objective } of reportRecords()) {
    const entry = people.get(row.profile_id) ?? {
      profileId: row.profile_id,
      assigned: 0,
      completed: 0,
      review: 0,
    };
    entry.assigned += 1;
    if (row.status === 'completado') entry.completed += 1;
    if (row.status === 'en_revision') entry.review += 1;
    people.set(row.profile_id, entry);
  }

  const peopleList = [...people.values()].sort(
    (a, b) => b.completed - a.completed || a.profileId.localeCompare(b.profileId),
  );
  nodes.reportPeople.innerHTML = peopleList.length
    ? peopleList
        .map((person) => {
          const percent = person.assigned
            ? Math.round((person.completed / person.assigned) * 100)
            : 0;
          return `
            <article class="person-report">
              ${avatarHtml(person.profileId)}
              <div class="person-report-main">
                <div class="person-report-top">
                  <span class="person-report-name">${escapeHtml(profileName(person.profileId))}</span>
                  <span class="person-report-count">${person.completed}/${person.assigned}</span>
                </div>
                <div class="obj-progress"><span style="width:${percent}%"></span></div>
              </div>
            </article>`;
        })
        .join('')
    : `<div class="empty-state">${icon('target')}<span>Sin actividad</span></div>`;

  const records = reportRecords();
  nodes.reportCount.textContent = String(records.length);
  nodes.reportBody.innerHTML = records.length
    ? records
        .map(({ row, objective }) => {
          const date = row.reviewed_at || row.submitted_at || row.updated_at || objective.created_at;
          const start = new Date(objective.created_at).getTime();
          const end = row.reviewed_at ? new Date(row.reviewed_at).getTime() : Date.now();
          return `
            <tr class="report-row status-${row.status}">
              <td class="report-date">${escapeHtml(formatDate(date))}</td>
              <td class="report-objective">${escapeHtml(objective.title)}</td>
              <td class="report-person">${avatarHtml(row.profile_id, 'mini')}<span class="report-person-name">${escapeHtml(profileName(row.profile_id))}</span></td>
              <td>${statusPill(row.status)}</td>
              <td class="report-time">${escapeHtml(formatDuration(end - start))}</td>
            </tr>`;
        })
        .join('')
    : `<tr><td colspan="5"><div class="empty-state">${icon('clock')}<span>Sin objetivos</span></div></td></tr>`;

  const events = state.events.slice(0, 60);
  nodes.timeline.innerHTML = events.length
    ? events
        .map((event) => {
          const objective = objectiveById(event.objective_id);
          const subject = event.assignee_id ? profileName(event.assignee_id) : '';
          const labels = {
            creado: 'Objetivo creado',
            asignado: `Asignado a ${subject}`,
            enviado: `${subject} envió a revisión`,
            aprobado: `${subject} completó`,
            devuelto: `${subject} volvió a pendiente`,
          };
          const kindIcon = {
            creado: 'target',
            asignado: 'plus',
            enviado: 'eye',
            aprobado: 'check',
            devuelto: 'undo',
          };
          return `
            <div class="timeline-item kind-${event.kind}">
              <span class="timeline-dot">${icon(kindIcon[event.kind] ?? 'target')}</span>
              <div class="timeline-main">
                <div class="timeline-text">${escapeHtml(labels[event.kind] ?? 'Actividad')}</div>
                <div class="timeline-meta">
                  <span class="timeline-objective">${escapeHtml(objective?.title ?? '—')}</span>
                  <span>${escapeHtml(formatDate(event.created_at))}</span>
                </div>
              </div>
            </div>`;
        })
        .join('')
    : `<div class="empty-state">${icon('clock')}<span>Sin actividad</span></div>`;
}

/* ------------------------------------------------------------------ */
/* Datos y animaciones                                                 */
/* ------------------------------------------------------------------ */

function renderAll() {
  renderChrome();
  renderHero();
  renderStats();
  renderComposer();
  renderIdeas();
  renderBoard();
  renderReport();
}

function celebrateKeys() {
  const pending = [];
  const next = new Map();
  for (const row of state.assignees) {
    const key = `${row.objective_id}:${row.profile_id}`;
    next.set(key, row.status);
    if (
      state.initialized &&
      row.status === 'completado' &&
      state.lastStatuses.get(key) !== 'completado' &&
      !state.celebrated.has(key)
    ) {
      state.celebrated.add(key);
      pending.push(row.objective_id);
    }
  }
  state.lastStatuses = next;
  return pending;
}

function burstAt(anchor) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = anchor?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
  const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
  let layer = document.querySelector('.confetti-layer');
  if (!layer) {
    layer = el('<div class="confetti-layer" aria-hidden="true"></div>');
    document.body.append(layer);
  }
  const colors = ['#f97316', '#fb923c', '#15803d', '#facc15', '#ea580c', '#22c55e'];
  for (let index = 0; index < 20; index += 1) {
    const piece = el('<span class="confetti"></span>');
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[index % colors.length];
    piece.style.setProperty('--dx', `${(Math.random() - 0.5) * 220}px`);
    piece.style.setProperty('--dy', `${-60 - Math.random() * 140}px`);
    piece.style.setProperty('--rot', `${Math.random() * 540 - 270}deg`);
    piece.style.animationDelay = `${Math.random() * 90}ms`;
    layer.append(piece);
    window.setTimeout(() => piece.remove(), 1500);
  }
}

function highlightObjective(id) {
  window.setTimeout(() => {
    const card = nodes.board.querySelector(`[data-objective="${id}"]`);
    if (!card) return;
    card.classList.add('is-new');
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => card.classList.remove('is-new'), 1800);
  }, 80);
}

async function fetchData() {
  const monitor = isMonitor(state.ctx.profile);
  const [objectives, assignees, profiles, ideas, events] = await Promise.all([
    loadObjectives(),
    loadObjectiveAssignees(),
    loadProfiles(),
    monitor ? Promise.resolve([]) : loadIdeas(),
    monitor ? loadObjectiveEvents() : Promise.resolve([]),
  ]);
  state.objectives = objectives;
  state.assignees = assignees;
  state.profiles = profiles;
  state.ideas = ideas;
  state.events = events;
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
      state.events,
    ]);
    if (state.rendered && signature === state.signature) return;
    const pending = celebrateKeys();
    renderAll();
    state.signature = signature;
    state.rendered = true;
    if (!state.initialized) state.initialized = true;
    pending.forEach((objectiveId, index) => {
      window.setTimeout(() => {
        const card = nodes.board.querySelector(`[data-objective="${objectiveId}"]`);
        burstAt(card ?? nodes.ring);
      }, 120 + index * 140);
    });
  } catch (error) {
    if (!silent) {
      toast(friendlyError(error, 'No se pudieron cargar los objetivos.'), { type: 'error' });
    }
  } finally {
    state.refreshing = false;
  }
}

async function changeStatus(objectiveId, profileId, status, anchor) {
  if (state.busy) return;
  state.busy = true;
  anchor?.classList.add('is-busy');
  try {
    await dbSetAssigneeStatus(objectiveId, profileId, status);
    if (status === 'completado') burstAt(anchor ?? nodes.ring);
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo cambiar el estado.'), { type: 'error' });
  } finally {
    state.busy = false;
    anchor?.classList.remove('is-busy');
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

async function discardIdea(id) {
  try {
    await dbDiscardIdea(id);
    await refresh({ silent: true });
  } catch (error) {
    toast(friendlyError(error, 'No se pudo descartar la idea.'), { type: 'error' });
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

function goToObjective(id) {
  const card = nodes.board.querySelector(`[data-objective="${id}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.add('is-new');
  window.setTimeout(() => card.classList.remove('is-new'), 1800);
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function bind() {
  nodes.form.addEventListener('submit', createObjective);
  nodes.titleInput.addEventListener('input', updateComposerState);
  nodes.ideaForm.addEventListener('submit', createIdea);
  nodes.originClear.addEventListener('click', clearOrigin);

  nodes.picker.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-assignee]');
    if (!chip) return;
    const id = chip.dataset.assignee;
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    chip.classList.toggle('is-selected', state.selected.has(id));
    chip.setAttribute('aria-pressed', String(state.selected.has(id)));
    updateComposerState();
  });

  nodes.board.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    const objectiveId = button.dataset.objective;
    if (action === 'delete-objective') {
      removeObjective(objectiveId);
      return;
    }
    if (action === 'submit') {
      changeStatus(objectiveId, me(), 'en_revision', button);
      return;
    }
    if (action === 'reopen') {
      changeStatus(objectiveId, me(), 'pendiente', button);
      return;
    }
    if (action === 'approve') {
      changeStatus(objectiveId, button.dataset.profile, 'completado', button);
      return;
    }
    if (action === 'return') {
      changeStatus(objectiveId, button.dataset.profile, 'pendiente', button);
    }
  });

  nodes.ideasList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const idea = state.ideas.find((item) => item.id === button.dataset.idea);
    if (button.dataset.action === 'convert' && idea) startConvert(idea);
    if (button.dataset.action === 'discard') discardIdea(button.dataset.idea);
    if (button.dataset.action === 'delete-idea') removeIdea(button.dataset.idea);
    if (button.dataset.action === 'goto-objective') goToObjective(button.dataset.objective);
  });

  nodes.logout.addEventListener('click', async () => {
    await signOut();
    location.replace('login.html');
  });

  AUTH?.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') location.replace('login.html');
  });

  window.addEventListener('focus', () => refresh({ silent: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh({ silent: true });
  });
  state.timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') refresh({ silent: true });
  }, 20000);
}

function paintStaticIcons() {
  nodes.submit.innerHTML = icon('plus');
  nodes.ideaSubmit.innerHTML = icon('send');
  nodes.ideasIcon.innerHTML = icon('spark');
  nodes.reportIcon.innerHTML = icon('target');
  nodes.timelineIcon.innerHTML = icon('clock');
  nodes.originClear.innerHTML = icon('x');
  nodes.ringIcon.innerHTML = icon('target');
}

async function boot() {
  if (!AUTH) {
    document.body.innerHTML =
      '<div class="page-center"><div class="card fatal-card"><h1>Falta configurar la conexión interna</h1><p>Revisa <code>docs/assets/js/config.js</code>.</p></div></div>';
    return;
  }
  try {
    state.ctx = await getAuthContext();
    if (!state.ctx) {
      location.replace('login.html');
      return;
    }
    paintStaticIcons();
    bind();
    await refresh();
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
