import { parseFirstRun, stageFirstRunStatement, type InstallerLayout } from "../../../../management/integration/first-run";
import { pageSettingsSchema } from "../../shared/schemas";
import type { AppBindings } from "../../app/types";
import { companyContent } from "./company-content";
// rer's isolated build writes the company's public first-run answers here before it builds.
import firstRunInput from "../../../first-run.json";

const profile = pageSettingsSchema.pick({ pageName: true, tagline: true, accentColor: true, timezone: true });

function validTimezone(timezone: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); return true; }
  catch { return false; }
}

/** The first page and its first-run answers, from the installation's own bindings.
 * rer's isolated deploy has no Cloudflare access for Lamp's setup script, so the setup
 * answers arrive as Worker bindings (deploy.json), and the Worker stores them once, when
 * its owner is claimed. Trusted and managed installs store them at setup and bind none. */
export function bindingSetup(env: AppBindings): { page: ReturnType<typeof profile.parse>; layout: InstallerLayout | null } | null {
  if (env.LAMP_PAGE_NAME === undefined) return null;
  const page = profile.parse({
    pageName: env.LAMP_PAGE_NAME, tagline: env.LAMP_PAGE_TAGLINE,
    accentColor: env.LAMP_ACCENT_COLOR, timezone: env.LAMP_PAGE_TIMEZONE,
  });
  if (!validTimezone(page.timezone)) throw new Error("LAMP_PAGE_TIMEZONE is not a valid time zone.");
  const layout = parseFirstRun(env.LAMP_FIRST_RUN);
  const content = (firstRunInput as { content?: Record<string, unknown> }).content;
  if (layout === null || !content) return { page, layout };
  // The same merge as the installer's: offers become components unless the owner named the layout.
  const company = companyContent(content);
  const components = env.LAMP_FIRST_RUN?.trim() ? [] : company.components;
  return { page, layout: {
    ...layout,
    components: [...layout.components, ...components.map(component => component.name)],
    company: {
      supportEmail: company.supportEmail, contactUrl: company.contactUrl,
      descriptions: Object.fromEntries(components.filter(component => component.description)
        .map(component => [component.name, component.description])),
    },
  } };
}

/** Store the bound page and stage its first-run answers, once. Later claims, sign-ins and
 * the owner's own edits are never overwritten: both statements only fill what is absent. */
export async function applyBindingSetup(env: AppBindings) {
  const setup = bindingSetup(env);
  if (!setup) return;
  const { page, layout } = setup;
  const now = new Date().toISOString();
  const sender = (env.MAIL_PROVIDER === "rer" ? env.MAIL_FROM : env.MAIL_FROM_ADDRESS) ?? "";
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO page_settings (id, page_name, tagline, accent_color, timezone, hostname, feed_id,
        footer_credit_enabled, widget_allowed_origins, mail_from_address, created_at, updated_at)
      SELECT 'default', ?, ?, ?, ?, ?, lower(hex(randomblob(16))), 1, '[]', ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM page_settings WHERE id = 'default')`)
      .bind(page.pageName, page.tagline, page.accentColor, page.timezone, env.LAMP_PAGE_HOST, sender, now, now),
    env.DB.prepare(stageFirstRunStatement(layout)),
  ]);
}
