import { componentStateLabel } from "../../shared/component-state-label";
import type { ComponentState } from "../../shared/domain";

import { escapeHtml, escapeXml } from "./format";

import workingShareImage from "./assets/share-working.png?inline";
import slowShareImage from "./assets/share-slow.png?inline";
import partialShareImage from "./assets/share-partial.png?inline";
import downShareImage from "./assets/share-down.png?inline";
import maintenanceShareImage from "./assets/share-maintenance.png?inline";

export interface BrandSnapshot {
  settings: { logoKey: string | null; pageName: string };
  overall: ComponentState;
  logoDataUrl: string | null;
  iconDataUrl?: string | null;
}

// The public page's state colours (styles/foundation.css), so the favicon dot matches the page's chips.
function stateColor(state: ComponentState) {
  if (state === "Operational") return "#19865a";
  if (state === "Under maintenance") return "#4f6fa8";
  if (state === "Degraded performance" || state === "Partially unavailable") return "#c98a12";
  return "#b44432";
}

const INK = "#182d24";

export function renderBrandSvg(model: BrandSnapshot, kind: "favicon" | "og" | "mark") {
  const { settings, overall } = model;
  const square = kind !== "og";
  const width = square ? 128 : 1200;
  const height = square ? 128 : 630;
  if (settings.logoKey && !model.logoDataUrl) throw new Error("Configured logo data is unavailable for public branding.");
  const icon = square ? model.iconDataUrl : null;
  const artwork = icon || model.logoDataUrl;
  const mark = artwork
    ? `<image href="${escapeXml(artwork)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid ${icon ? 'meet' : 'slice'}"${icon ? '' : ' opacity=".95"'}/>`
    : `<rect width="100%" height="100%" fill="${square ? INK : "#f8f6f0"}"/><text x="${square ? 18 : 70}" y="${square ? 80 : 300}" fill="${square ? "#fbfaf5" : INK}" font-family="system-ui,sans-serif" font-size="${square ? 62 : 120}" font-weight="600">${escapeXml(settings.pageName.slice(0, 1).toUpperCase())}</text>`;
  const label = square ? "" : `<rect x="50" y="${height - 156}" width="1100" height="106" rx="18" fill="${INK}" fill-opacity=".92"/><text x="88" y="${height - 88}" fill="#fbfaf5" font-family="system-ui,sans-serif" font-size="50" font-weight="600">${escapeXml(`${settings.pageName}: ${componentStateLabel(overall)}`)}</text>`;
  const radius = kind === "favicon" ? 23 : 62;
  const cx = kind === "favicon" ? 101 : 1090;
  const cy = kind === "favicon" ? 27 : 110;
  const status = kind === "mark" || (kind === "favicon" && icon) ? "" : `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${stateColor(overall)}" stroke="white" stroke-width="${kind === "favicon" ? 7 : 14}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(kind === "mark" ? settings.pageName : `${settings.pageName}: ${componentStateLabel(overall)}`)}">${mark}${status}${label}</svg>`;
}

const stockShareImages: Record<ComponentState, string> = {
  Operational: workingShareImage,
  "Degraded performance": slowShareImage,
  "Partially unavailable": partialShareImage,
  "Major outage": downShareImage,
  "Under maintenance": maintenanceShareImage,
};

export function sharePngBody(overall: ComponentState, uploaded?: string | null) {
  const image = uploaded ?? stockShareImages[overall];
  return image.slice(image.indexOf(",") + 1);
}

export const defaultShareImageSize = { width: 1200, height: 630 };

export function openGraphBrand(pageName: string, overall: ComponentState, origin: string, shareImage = defaultShareImageSize) {
  const title = escapeHtml(`${pageName}: ${componentStateLabel(overall)}`);
  const image = escapeHtml(`${origin}/assets/og.png`);
  // A wide preview (1200 × 630 is the norm) gets the large card; a square icon stays a small one.
  const card = shareImage.width >= shareImage.height * 1.5 ? "summary_large_image" : "summary";
  return `<meta property="og:title" content="${title}"><meta property="og:image" content="${image}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="${shareImage.width}"><meta property="og:image:height" content="${shareImage.height}"><meta property="og:image:alt" content="${title}"><meta name="twitter:card" content="${card}">`;
}
