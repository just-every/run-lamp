import subscriptionSource from "./styles/subscription.css?raw";
import type { HeaderText, PageTheme } from "../../shared/page-theme";
import { themeStyles } from "./theme-rendering";
import statusSource from "./styles/status.css?raw";
import componentsSource from "./styles/components.css?raw";
import marksSource from "./styles/marks.css?raw";
import recordSource from "./styles/record.css?raw";
import documentsSource from "./styles/documents.css?raw";
import responsiveSource from "./styles/responsive.css?raw";
import { localPublicPageFonts } from "./local-fonts";
import { foundationStyles } from "./brand-tokens";

/** The public page's stylesheet: the business's accent substituted into Lamp's quiet public design. */
export function publicStyles(accentColor: string, theme: PageTheme, origin: string, headerText?: HeaderText) {
  return `${localPublicPageFonts}${foundationStyles(accentColor, headerText)}${statusSource}${componentsSource}${marksSource}${recordSource}${subscriptionSource}${documentsSource}${responsiveSource}${themeStyles(theme, origin)}`;
}
