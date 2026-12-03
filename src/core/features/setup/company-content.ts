import { z } from "zod";
import { publicFooterSchema } from "../../shared/public-footer.ts";

const inputSchema = z.object({
  offers: z.array(z.object({ name: z.string().trim().min(1).max(160) })).max(50).default([]),
  website: z.url({ protocol: /^https?$/ }).optional(),
  email: publicFooterSchema.shape.supportEmail.optional(),
});

// Lamp's component names are limited to 120 characters. Keep the full offer in
// its description when shortening it, including offers with the same prefix.
function componentLabels(names: string[]) {
  const seen = new Set<string>();
  const labels = new Set<string>();
  const components = [];
  for (const full of names) {
    const key = full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let name = full.length > 120 ? full.slice(0, 119).toWellFormed() + "…" : full;
    for (let n = 2; labels.has(name.toLowerCase()); n++) {
      const suffix = `… (${n})`;
      name = full.slice(0, 120 - suffix.length).toWellFormed() + suffix;
    }
    labels.add(name.toLowerCase());
    components.push({ name, description: name === full ? "" : full });
  }
  return components;
}

export function companyContent(content: Record<string, unknown>) {
  const { offers, website, email } = inputSchema.parse(content);
  const url = website ? new URL(website) : null;
  if (url?.username || url?.password) throw new Error("A public company website cannot contain credentials.");
  const names = offers.length ? offers.map(offer => offer.name) : url ? [url.hostname] : [];
  const contactUrl = url?.protocol === "https:" ? publicFooterSchema.shape.contactUrl.parse(website) : "";
  return { components: componentLabels(names), supportEmail: email ?? "", contactUrl };
}
