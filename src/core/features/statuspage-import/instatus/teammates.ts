import { z } from "zod";
import type { SourceTeammate } from "../source";
import type { Accounting } from "../rows";
import { instatusId } from "./schema";

export const teammateSchema = z.object({
  id: instatusId,
  user: z.object({
    id: instatusId,
    name: z.string().nullable(),
    email: z.email().max(254),
    avatar: z.string().nullable().optional(),
  }).passthrough().nullish(),
}).passthrough();

export const teammateAccessSchema = z.object({
  pageId: instatusId,
  teammates: z.array(z.object({
    id: instatusId,
    status: z.enum(["active", "pending", "inactive"]),
    permission: z.string().min(1).max(80),
    lampRole: z.enum(["communicator", "responder", "viewer"]).optional(),
  }).strict()).max(5000),
}).strict();
type TeammateAccess = z.infer<typeof teammateAccessSchema>;

export function normalizeTeammates(rows: Array<Record<string, unknown>>, access: TeammateAccess | undefined) {
  const teammates = rows.map(row => teammateSchema.parse(row));
  const reviews = new Map(access?.teammates.map(review => [review.id, review]));
  const sourceIds = new Set(teammates.map(row => row.id));
  if ((access?.teammates.length ?? 0) !== reviews.size || [...reviews.keys()].some(id => !sourceIds.has(id))) {
    throw new Error("The teammate access review contains duplicate or unmatched Instatus teammate IDs.");
  }
  const addresses = new Map<string, number>();
  for (const { user } of teammates) {
    if (user) {
      const email = user.email.toLowerCase();
      addresses.set(email, (addresses.get(email) ?? 0) + 1);
    }
  }
  const people: SourceTeammate[] = [], accounting: Accounting[] = [];
  for (const row of teammates) {
    const review = reviews.get(row.id);
    const email = row.user?.email.toLowerCase();
    const name = `Instatus teammate ${row.id}`;
    let reason: string | undefined;
    if (!email) reason = "The source did not identify an account for this teammate.";
    else if (addresses.get(email)! > 1) reason = "More than one source teammate uses this sign-in address. Review the source memberships and export again.";
    else if (!review) reason = "The Instatus response omits role and active state. Include the owner's teammate access review.";
    else if (review.status !== "active") reason = `The owner verified that this source membership is ${review.status}; no active access was granted.`;
    else if (review.permission === "FULL" && review.lampRole) reason = "An Instatus Owner can match the current Lamp Owner. Move in does not translate ownership into another role.";
    else if (!["FULL", "MEMBER", "EDITOR", "WRITE"].includes(review.permission)) reason = "Lamp has no equivalent access for this read-only or custom Instatus role.";
    else if (review.permission !== "FULL" && !review.lampRole) reason = "The owner must choose a Lamp role for this active teammate.";
    if (reason) {
      accounting.push({ kind: "teammate", sourceId: row.id, name, outcome: "skipped", reason });
      continue;
    }
    people.push({
      id: row.id,
      email: email!,
      displayName: row.user!.name,
      sourcePermission: review!.permission,
      lampRole: review!.lampRole ?? "owner",
      avatarPresent: Boolean(row.user?.avatar),
    });
  }
  return { people, accounting, reviews };
}
