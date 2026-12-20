import { pageDefaults } from '../../src/core/features/setup/page-defaults.ts';
export { pageDefaults };

export function installerDefaults() {
  return { target: 'local', OWNER_DISPLAY_NAME: 'Owner', ...pageDefaults };
}
