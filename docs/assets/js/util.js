const EMOJI_PATTERN = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}]/gu;

export function stripEmoji(value) {
  return String(value ?? '').replace(EMOJI_PATTERN, '').replace(/\s{2,}/g, ' ').trim();
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatDate(value, { withTime = true } = {}) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

export function relativeTime(value) {
  if (!value) return '—';
  const diff = Date.now() - new Date(value).getTime();
  if (Number.isNaN(diff)) return '—';
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `hace ${days} d`;
  return formatDate(value, { withTime: false });
}

export const STATUS_LABELS = {
  active: 'Activo',
  inactive: 'Inactivo',
  idle: 'Inactiva',
  queued: 'En cola',
  preparing: 'Preparando',
  running: 'Ejecutando',
  paused: 'Pausada',
  completed: 'Completada',
  failed: 'Error',
  cancelled: 'Cancelada',
  open: 'Abierto',
  draft: 'Borrador',
  merged: 'Fusionado',
  closed: 'Cerrado',
};

export const statusLabel = (status) => STATUS_LABELS[status] ?? status ?? '—';

export function el(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

export function toast(message, { type = 'info', timeout = 4200 } = {}) {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = el('<div class="toast-host" role="status" aria-live="polite"></div>');
    document.body.append(host);
  }
  const node = el(`<div class="toast toast-${type}">${escapeHtml(message)}</div>`);
  host.append(node);
  setTimeout(() => {
    node.classList.add('toast-out');
    setTimeout(() => node.remove(), 250);
  }, timeout);
}

export function confirmAction(message) {
  return window.confirm(message);
}

export function copyToClipboard(text) {
  return navigator.clipboard?.writeText(text).catch(() => {});
}
