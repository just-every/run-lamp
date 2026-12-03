// The independently exported Management plan and the seed share the native first-run
// format. Keep this module inside the integration so both installs validate the same answers.
import { z } from "zod";

const nameLimit = 120;
// D1 limits a single SQL statement to 100 KB. Leave room for the staging SQL.
const stagedLayoutLimit = 95_000;
export const firstRunLeaseMs = 5 * 60_000;

export type InstallerLayout = z.infer<typeof firstRunSchema> & {
  company?: { descriptions: Record<string, string>; supportEmail: string; contactUrl: string };
};

function quotedLayout(layout: InstallerLayout | null) {
  const answer = layout === null ? "review" : JSON.stringify(layout);
  return "'" + answer.replaceAll("'", "''") + "'";
}
const componentNames = z.array(z.string().trim()).max(200).superRefine((names, context) => {
  const firstOccurrence = new Map<string, number>();
  for (const [index, name] of names.entries()) {
    const key = name.toLowerCase();
    const first = firstOccurrence.get(key);
    let message: string | undefined;
    if (!name) message = "is empty. Enter a name or remove the blank line.";
    else if (name.length > nameLimit) message = `is ${name.length} characters. The limit is ${nameLimit}.`;
    else if (first !== undefined) message = `duplicates component ${first + 1}.`;
    else firstOccurrence.set(key, index);
    if (message) context.addIssue({ code: "custom", path: [index], message });
  }
});

export const firstRunSchema = z.object({
  components: componentNames.default([]),
  groups: z.array(z.object({ name: z.string().trim().min(1).max(nameLimit), components: componentNames }).strict()).max(25).default([]),
}).strict();

export function firstRunError(error: z.ZodError) {
  const issue = error.issues[0];
  const [field, row, groupField, groupRow] = issue.path;
  const detail = issue.code === "custom" ? issue.message : "must be a component name.";
  if (field === "components" && typeof row === "number") return `Component ${row + 1} ${detail}`;
  if (field === "groups" && typeof row === "number" && groupField === "components" && typeof groupRow === "number") {
    return `Group ${row + 1}, component ${groupRow + 1} ${detail}`;
  }
  return "Invalid setup action.";
}

// The setup manifest carries text. Both the installer and the browser publish
// the same component/group layout, with the same limits and duplicate checks.
export function parseFirstRun(value?: unknown) {
  if (value !== undefined && typeof value !== 'string') throw Error('LAMP_FIRST_RUN must be JSON text or review.');
  const text = value?.trim();
  if (text === 'review') return null;

  let input = {};
  if (text) {
    try { input = JSON.parse(text); }
    catch { throw Error('LAMP_FIRST_RUN must contain a JSON object with components or groups, or review.'); }
  }
  const layout = firstRunSchema.safeParse(input);
  if (!layout.success) throw Error(`LAMP_FIRST_RUN: ${firstRunError(layout.error)}`);
  if (new TextEncoder().encode(quotedLayout(layout.data)).byteLength > stagedLayoutLimit) {
    throw Error('LAMP_FIRST_RUN is too large to stage. Supply a smaller first component layout.');
  }
  return layout.data;
}

// Only the installer writes these answers. An omitted answer preserves a company's
// pending choice. Publication holds the same lease as the interactive first run.
export function stageFirstRunStatement(layout: InstallerLayout | null, replaceDraft = false, { preserveReview = false } = {}) {
  const replacement = `UPDATE SET evidence_key=excluded.evidence_key, checked_at=excluded.checked_at
    WHERE evidence_key<>excluded.evidence_key${preserveReview ? " AND evidence_key<>'review'" : ""}`;
  return `INSERT INTO setup_readiness(step,evidence_key,checked_at)
    SELECT 'first-run-answers', ${quotedLayout(layout)}, strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE NOT EXISTS(SELECT 1 FROM setup_readiness WHERE step IN ('first-run','first-run-publishing','first-run-started'))
    ON CONFLICT(step) DO ${replaceDraft ? replacement : "NOTHING"};`;
}
