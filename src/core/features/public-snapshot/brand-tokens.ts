import foundationSource from "./styles/foundation.css?raw";
import type { HeaderText } from "../../shared/page-theme";
import { accentInk, accentLift, accentText, darkAccentInk, logoHalo, mix } from "../../shared/accent-ink";

const coolPaper = "#f5f9fb";

/** Build the public colour tokens from the saved accent and header text choice. */
function brandTokens(accentColor: string, headerText: HeaderText) {
  const tint = mix(accentColor, "#ffffff", 0.86);
  const automaticInk = accentInk(accentColor);
  const ink = headerText === "white" ? "#ffffff" : headerText === "dark" ? darkAccentInk(accentColor) : automaticInk;
  // A cool base gives bright accents depth. Even the lightest possible blend supports AA white text.
  const subscribe = mix(accentColor, "#080a35", 0.64);
  return [
    `--accent:${accentColor}`,
    `--accent-ink:${automaticInk}`,
    `--header-ink:${ink}`,
    `--band-wave:${accentLift(accentColor, ink, 0.2)}`,
    `--band-current:${accentLift(accentColor, ink, 0.42)}`,
    `--subscribe-shade:${subscribe}`,
    `--cool-paper:${coolPaper}`,
    `--accent-tint:${tint}`,
    `--accent-text:${accentText(accentColor, tint, coolPaper)}`,
    `--logo-halo:${logoHalo(accentColor)}`,
  ].join(";");
}

/** Lamp's public foundation stylesheet in the business's brand colour. */
export function foundationStyles(accentColor: string, headerText: HeaderText = "automatic") {
  return foundationSource.replace("__LAMP_BRAND_TOKENS__", brandTokens(accentColor, headerText));
}
