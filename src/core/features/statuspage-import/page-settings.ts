import { emailBrandingSchema } from "../../shared/email-branding";
import { initialPalette, themeSchema, type PageTheme } from "../../shared/page-theme";
import { defaultPublicFooter, publicFooterSchema } from "../../shared/public-footer";
import { validatePageTheme } from "../page-settings/theme-safety";
import type { Mapped } from "./rows";

export type ImportedPageSettings = { id: string; page_name: string; tagline: string; timezone: string; accent_color: string; theme: string; email_branding: string; before_json: string | null };

const paletteFields = {
  css_body_background_color: "background", css_font_color: "text", css_link_color: "link",
  css_greens: "operational", css_yellows: "degraded", css_oranges: "partial", css_reds: "major", css_blues: "maintenance",
} as const;

/** The source Page is one reviewed target. Missing fields keep the native values
 * that preceded the import. Unsupported properties are named without printing values. */
export function mapPageSettings(page: Record<string, unknown>, current?: ImportedPageSettings): Mapped {
  if (!current) throw new Error("Set up the primary Lamp page before moving in its Statuspage settings.");
  const { before_json, ...live } = current;
  // A catch-up replaces the preceding source presentation. Its baseline
  // retains the owner's settings and links from before the first import.
  const presentation: typeof live = before_json ? JSON.parse(before_json) : live;
  const value = { ...presentation, before_json: before_json ?? JSON.stringify(live) };
  const sourceId = String(page.id);
  const used = new Set(["id", "viewers_must_be_team_members", "ip_restrictions", "created_at", "updated_at"]);
  const notes: string[] = [];
  const theme = themeSchema.parse(JSON.parse(presentation.theme));
  const collect = (key: string) => { used.add(key); return page[key]; };
  function copyText(key: string, column: "page_name" | "tagline", limit: number) {
    const raw = collect(key);
    if (typeof raw !== "string" || !raw.trim()) return;
    const text = Array.from(raw.trim());
    value[column] = text.slice(0, limit).join("");
    if (text.length > limit) notes.push(`${key} shortened to ${limit} characters`);
  }
  copyText("name", "page_name", 120);
  copyText(page.page_description ? "page_description" : "headline", "tagline", 280);
  const zone = collect("time_zone");
  if (typeof zone === "string" && zone) {
    try { new Intl.DateTimeFormat("en", { timeZone: zone }); value.timezone = zone; }
    catch { notes.push("time_zone is not an IANA time zone supported by Lamp"); }
  }

  const palette: NonNullable<PageTheme["palette"]> = { ...(theme.palette ?? initialPalette) };
  let hasColors = false;
  for (const [key, color] of Object.entries(paletteFields)) {
    const hex = collect(key);
    if (hex == null) continue;
    if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/iu.test(hex)) { notes.push(`${key} is not a six-digit hex color`); continue; }
    palette[color] = hex;
    hasColors = true;
  }
  if (hasColors) {
    try {
      validatePageTheme({ palette }, { origin: "https://example.org", imagePaths: [] });
      theme.palette = palette;
      if (typeof page.css_link_color === "string" && palette.link === page.css_link_color) value.accent_color = palette.link;
    } catch { notes.push("the source palette fails Lamp's contrast requirement and was left in the saved response"); }
  }
  const robots = collect("hidden_from_search");
  if (typeof robots === "boolean") theme.hideFromSearch = robots;
  for (const key of ["url", "support_url"]) {
    const link = collect(key);
    if (link == null || link === "") continue;
    const safe = publicFooterSchema.shape.contactUrl.safeParse(link);
    if (!safe.success) { notes.push(`${key} is not an HTTPS public link`); continue; }
    if (key === "support_url") theme.publicFooter = { ...(theme.publicFooter ?? defaultPublicFooter), contactUrl: safe.data };
    else if (!theme.headerLinks.some(existing => existing.href === safe.data)) theme.headerLinks.push({ label: "Website", href: safe.data });
  }
  if (JSON.stringify(theme) !== JSON.stringify(themeSchema.parse(JSON.parse(presentation.theme)))) value.theme = JSON.stringify(theme);
  const footer = collect("notifications_email_footer");
  if (typeof footer === "string") {
    const branding = emailBrandingSchema.safeParse({ ...JSON.parse(presentation.email_branding), footer });
    if (branding.success) value.email_branding = JSON.stringify(branding.data);
    else notes.push("notifications_email_footer exceeds Lamp's plain-text footer constraints");
  }
  const remaining = Object.keys(page).filter(key => !used.has(key) && page[key] != null).sort();
  if (remaining.length) notes.push(`source-only settings (${remaining.join(", ")}): no matching presentation field, or controlled by this installation's hosting, sender or channel configuration`);
  const reason = ["Page presentation carried into Settings. Source identity and timestamps stay with the reviewed page.", ...notes].join(" ");
  return { kind: "page", sourceId, value: { tables: { statuspage_import_page_values: [value] } },
    accounting: [{ kind: "page", sourceId, name: "Page settings", outcome: notes.length ? "changed" : "imported", reason }] };
}
