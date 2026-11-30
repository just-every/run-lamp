import type { LiveStatus } from "../../overview/live-status";
import type { SettingsForm } from "./settings-form";
import { ClientExtensionSlot } from "../../../app/client/extensions";
import { PageHero } from "./page-hero";
import { PublicFooterCard } from "./public-footer-card";

import { zoneOffset } from "../../../shared/timezone-label";
import { TimezoneField } from "../../../app/client/ui/timezone-field";

/** Settings › Page under Lamp's drawing of it: where the page lives, then its name, tagline and time zone. */
export function PageSettingsTab({ settings, live, markSrc, update }: {
  settings: SettingsForm; live: LiveStatus | null; markSrc: string;
  update: <K extends keyof SettingsForm>(field: K, value: SettingsForm[K], immediate?: boolean) => void;
}) {
  return <>
    <PageHero live={live} markSrc={markSrc} />
    <section className="data-card page-card" aria-labelledby="page-card-title">
      <p className="card-kicker" id="page-card-title">Page</p>
      <label className="form-label">Page name<input required maxLength={120} value={settings.pageName} onChange={event => update("pageName", event.target.value)} /></label>
      <label className="form-label">Tagline<textarea required maxLength={280} value={settings.tagline} onChange={event => update("tagline", event.target.value)} /></label>
      <div id="page-timezone">
        <TimezoneField value={settings.timezone} onChange={zone => update("timezone", zone, true)} />
        <details className="timezone-details">
          <summary>Time zone details</summary>
          <p>Current offset: {zoneOffset(settings.timezone, new Date())}</p>
        </details>
      </div>
    </section>
    <PublicFooterCard value={settings.theme.publicFooter} onChange={(publicFooter, immediate) => update("theme", { ...settings.theme, publicFooter }, immediate)} />
    <ClientExtensionSlot id="settings.sections.v1" context={{}} />
  </>;
}
