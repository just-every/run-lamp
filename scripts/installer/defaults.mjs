// rer stores only answers that differ from these checkout defaults.
export const pageDefaults = {
  LAMP_PAGE_NAME: 'Status',
  LAMP_PAGE_TAGLINE: 'Current service status',
  LAMP_PAGE_TIMEZONE: 'UTC',
  LAMP_ACCENT_COLOR: '#2563eb',
};

export function installerDefaults() {
  return { target: 'local', OWNER_DISPLAY_NAME: 'Owner', ...pageDefaults };
}
