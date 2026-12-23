import { z } from "zod";
import { renderUpdateHtml } from "./update-links";

const header = (length: number) => z.string().trim().max(length).regex(/^[^\x00-\x1f\x7f\u2028\u2029]*$/, "Email headers cannot contain control characters.");
export const emailBrandingSchema = z.object({
  displayName: header(120).refine(value => !/["<>\\]/.test(value), "Display name cannot contain quotes, angle brackets or backslashes.").default(""),
  replyTo: z.union([z.literal(""), z.email()]).default(""),
  subjectPrefix: header(80).default(""),
  header: z.string().trim().max(500).regex(/^[^\x00-\x08\x0b-\x1f\x7f]*$/).default(""),
  footer: z.string().trim().max(1000).regex(/^[^\x00-\x08\x0b-\x1f\x7f]*$/).default(""),
  usePageLogo: z.boolean().default(false),
  postalLine: header(250).optional(),
}).strict();
export type EmailBranding = z.infer<typeof emailBrandingSchema>;
export const defaultEmailBranding = emailBrandingSchema.parse({});

export const managedMailIdentityReason = "Managed mail controls From and Reply-To.";

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A complete, wrapping document shared by subscriber mail and previews. */
export function renderEmailDocument(title: string, content: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head><body style="margin:0;padding:24px;color:#17212b;background:#fff;font-family:Arial,sans-serif;font-size:16px;line-height:1.5;overflow-wrap:anywhere"><main style="max-width:640px;margin:0 auto">${content}</main></body></html>`;
}

/** The saved sender name beside the page's From address. */
export const brandedSender = (branding: Pick<EmailBranding, "displayName">, fromAddress: string) => branding.displayName ? `"${branding.displayName}" <${fromAddress}>` : fromAddress;

/** Shared notification content for delivery and the operator's email preview.
 * Personal management/unsubscribe links are appended by delivery, outside all
 * editable wording. No setting is interpreted as HTML or as a destination URL. */
export function brandEmail(email: { subject: string; plainText: string }, input: {
  branding: EmailBranding; pageName: string; fromAddress: string; origin: string; hasLogo: boolean; pageUrl?: string; logoUrl?: string; subscriptionLinks?: { manageUrl: string; unsubscribeUrl: string }; displayBody?: string;
}) {
  const { branding, pageName, fromAddress, origin, hasLogo } = input;
  const subject = [branding.subjectPrefix, `${pageName}: ${email.subject}`].filter(Boolean).join(" ");
  const from = brandedSender(branding, fromAddress);
  const statusUrl = input.pageUrl ?? new URL("/", origin).href;
  const logoUrl = branding.usePageLogo && hasLogo ? input.logoUrl ?? new URL("/assets/logo", origin).href : undefined;
  const plainText = [pageName, branding.header, email.plainText, branding.footer, branding.postalLine].filter(Boolean).join("\n\n");
  const displayText = input.displayBody === undefined ? undefined : [pageName, branding.header, input.displayBody, branding.footer, branding.postalLine].filter(Boolean).join("\n\n");
  const html = renderEmailDocument(subject, `<p><a href="${escape(statusUrl)}">${escape(pageName)}</a></p>${logoUrl ? `<img src="${escape(logoUrl)}" alt="${escape(pageName)}" width="160" style="max-width:100%;height:auto">` : ""}${branding.header ? `<p>${renderUpdateHtml(branding.header)}</p>` : ""}<h1>${escape(email.subject)}</h1><div style="white-space:pre-wrap;overflow-wrap:anywhere">${renderUpdateHtml(input.displayBody ?? email.plainText)}</div>${branding.footer ? `<p>${renderUpdateHtml(branding.footer)}</p>` : ""}${branding.postalLine ? `<p>${escape(branding.postalLine)}</p>` : ""}${input.subscriptionLinks ? `<p><a href="${escape(input.subscriptionLinks.manageUrl)}">Manage subscription</a> · <a href="${escape(input.subscriptionLinks.unsubscribeUrl)}">Unsubscribe</a></p>` : ""}`);
  return { subject, plainText, html, from, ...(displayText === undefined ? {} : { displayText }), ...(branding.replyTo ? { replyTo: branding.replyTo } : {}), ...(logoUrl ? { logoUrl, logoAlt: pageName } : {}) };
}
