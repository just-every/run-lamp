import { z } from "zod";

const publicUrl = z.string().trim().max(2048).refine(value => {
  if (!/^https:\/\//i.test(value) || /[\\\p{Cc}\s]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}, "Enter an HTTPS link.").or(z.literal(""));

// The shared setup accepts plain mailboxes with ! and % in the local part.
const supportMailbox = /^[A-Za-z0-9_+'!%\-]+(?:\.[A-Za-z0-9_+'!%\-]+)*@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

export const publicFooterSchema = z.object({
  supportEmail: z.string().trim().max(254).pipe(z.email({ pattern: supportMailbox }).or(z.literal(""))).default(""),
  contactUrl: publicUrl.default(""),
  twitterUrl: publicUrl.default(""),
  facebookUrl: publicUrl.default(""),
  accessibilityUrl: publicUrl.default(""),
  showOperatorSignIn: z.boolean().default(true),
}).strict();

export type PublicFooter = z.infer<typeof publicFooterSchema>;
export const defaultPublicFooter = publicFooterSchema.parse({});
