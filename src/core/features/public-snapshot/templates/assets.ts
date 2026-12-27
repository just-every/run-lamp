import subscriptionSource from "../styles/subscription.css?raw";
import { themeStyles } from "../theme-rendering";
import type { PublicSnapshotModel } from "../renderer";
import sharedSource from "./styles/shared.css?raw";
import calmSource from "./styles/calm.css?raw";
import historyLedSource from "./styles/history-led.css?raw";
import regionsSource from "./styles/regions.css?raw";
import script from "./script.js?raw";
import subscribeScript from "../../subscribers/public-subscribe-form.js?raw";
import markPopoverScript from "../mark-popover.js?raw";
import marksSource from "../styles/marks.css?raw";
import { localPublicPageFonts } from "../local-fonts";
import { foundationStyles } from "../brand-tokens";
import { quietLabelStyles } from "./quiet-periods";
import { historyLedStyles } from "./history-led";
import { regionsMapStyles } from "./regions";
import type { TemplateName } from "./parts";

const sources: Record<TemplateName, string> = { calm: calmSource, uptime: historyLedSource, regions: regionsSource };

/** One stylesheet per published page: the bundled face, Lamp's public tokens in the business's accent, the shared
 *  template pieces and the chosen layout. The map's marker positions and the heatmap's date thinning travel here, as
 *  the page allows no inline style. */
export function templateStyles(template: TemplateName, model: PublicSnapshotModel) {
  const { accentColor } = model.settings;
  const generated = template === "regions" ? regionsMapStyles(model) : template === "uptime" ? historyLedStyles(model) : "";
  const labels = template === "calm" ? "" : quietLabelStyles(template === "uptime");
  return `${localPublicPageFonts}${foundationStyles(accentColor)}${sharedSource}${marksSource}${subscriptionSource}${sources[template]}${generated}${labels}${themeStyles(model.theme, model.origin)}`;
}

export const templateScript = script + subscribeScript + markPopoverScript;
