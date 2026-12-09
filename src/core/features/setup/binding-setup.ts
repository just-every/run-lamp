import { parseFirstRun, stageFirstRunStatement, type InstallerLayout } from "../../../../management/integration/first-run";
import { pageSettingsSchema } from "../../shared/schemas";
import type { AppBindings } from "../../app/types";
import { companyContent } from "./company-content";
// rer's isolated build writes the company's public first-run answers here before it builds.
import firstRunInput from "../../../first-run.json";

const profile = pageSettingsSchema.pick({ pageName: true, tagline: true, accentColor: true, timezone: true });
type Profile = ReturnType<typeof profile.parse>;
// The installer's page defaults (scripts/installer/defaults.mjs). A bound answer that does not parse takes its field's default.
const fallback: Profile = { pageName: "Status", tagline: "Current service status", accentColor: "#2563eb", timezone: "UTC" };

function validTimezone(timezone: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); return true; }
  catch { return false; }
}

function boundPage(env: AppBindings, invalid: string[]): Profile {
  const field = <K extends keyof Profile>(key: K, binding: keyof AppBindings, valid = (_: Profile[K]) => true): Profile[K] => {
    const parsed = profile.shape[key].safeParse(env[binding]);
    if (parsed.success && valid(parsed.data as Profile[K])) return parsed.data as Profile[K];
    if (env[binding] !== undefined) invalid.push(binding); // An unanswered optional answer takes its default quietly.
    return fallback[key];
  };
  return {
    pageName: field("pageName", "LAMP_PAGE_NAME"), tagline: field("tagline", "LAMP_PAGE_TAGLINE"),
    accentColor: field("accentColor", "LAMP_ACCENT_COLOR"), timezone: field("timezone", "LAMP_PAGE_TIMEZONE", validTimezone),
  };
}

function attempt<T>(read: () => T, otherwise: T, invalid: string[], name: string): T {
  try { return read(); } catch { invalid.push(name); return otherwise; }
}

/** The first page and its first-run answers, from the installation's own bindings.
 * rer's isolated deploy has no Cloudflare access for Lamp's setup script, so the setup
 * answers arrive as Worker bindings (deploy.json), and the Worker stores them once, when
 * its owner is claimed. Trusted and managed installs store them at setup and bind none.
 * rer checks only that the answers are present, so an answer that does not parse takes its
 * default here: the installation always gets a page, which the owner corrects in Settings. */
export function bindingSetup(env: AppBindings): { page: Profile; layout: InstallerLayout | null } | null {
  if (env.LAMP_PAGE_NAME === undefined) return null;
  const invalid: string[] = [];
  const page = boundPage(env, invalid);
  const firstRun = attempt(() => { parseFirstRun(env.LAMP_FIRST_RUN); return env.LAMP_FIRST_RUN; }, undefined, invalid, "LAMP_FIRST_RUN");
  const layout = parseFirstRun(firstRun);
  const content = (firstRunInput as { content?: Record<string, unknown> }).content;
  const company = layout && content ? attempt(() => companyContent(content), null, invalid, "src/first-run.json content") : null;
  if (invalid.length) console.warn(`Lamp stored its first page with defaults for invalid setup answers: ${invalid.join(", ")}.`);
  if (layout === null || !company) return { page, layout };
  // The same merge as the installer's: offers become components unless the owner named the layout.
  const components = firstRun?.trim() ? [] : company.components;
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
export async function applyBindingSetup(env: AppBindings): Promise<boolean> {
  const setup = bindingSetup(env);
  if (!setup) return false;
  const { page, layout } = setup;
  const now = new Date().toISOString();
  const sender = (env.MAIL_PROVIDER === "rer" ? env.MAIL_FROM : env.MAIL_FROM_ADDRESS) ?? "";
  const [stored] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO page_settings (id, page_name, tagline, accent_color, timezone, hostname, feed_id,
        footer_credit_enabled, widget_allowed_origins, mail_from_address, created_at, updated_at)
      SELECT 'default', ?, ?, ?, ?, ?, lower(hex(randomblob(16))), 1, '[]', ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM page_settings WHERE id = 'default')`)
      .bind(page.pageName, page.tagline, page.accentColor, page.timezone, env.LAMP_PAGE_HOST, sender, now, now),
    env.DB.prepare(stageFirstRunStatement(layout)),
  ]);
  // True only when this call stored the page: the scheduler then publishes the first run it staged.
  return stored.meta.changes > 0;
}
