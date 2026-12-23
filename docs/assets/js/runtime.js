export const config = window.MENUTECH_CONFIG ?? {};

export function supabaseUrl() {
  return String(config.supabaseUrl ?? '').replace(/\/$/, '');
}

export function supabaseAnonKey() {
  return String(config.supabaseAnonKey ?? '');
}

export function functionsBase() {
  return `${supabaseUrl()}/functions/v1`;
}

export function isConfigured() {
  return Boolean(supabaseUrl() && supabaseAnonKey() && !supabaseUrl().includes('TU-PROYECTO'));
}

export const brand = () => ({
  name: localStorage.getItem('menutech.brand.name') || config.platformName || 'MenutechIA',
  logoUrl: localStorage.getItem('menutech.brand.logo') || config.logoUrl || '',
  accent: localStorage.getItem('menutech.brand.accent') || config.accent || '#f97316',
});

export function applyBranding() {
  const { name, accent, logoUrl } = brand();
  document.documentElement.style.setProperty('--accent', accent);
  document.querySelectorAll('[data-brand-name]').forEach((node) => {
    node.textContent = name;
  });
  document.querySelectorAll('[data-brand-logo]').forEach((node) => {
    if (logoUrl) {
      node.src = logoUrl;
      node.hidden = false;
    } else {
      node.hidden = true;
    }
  });
}

export function storeBranding({ platformName, accent, logoUrl }) {
  if (platformName) localStorage.setItem('menutech.brand.name', platformName);
  if (accent) localStorage.setItem('menutech.brand.accent', accent);
  localStorage.setItem('menutech.brand.logo', logoUrl ?? '');
  applyBranding();
}
