import { realpath } from "node:fs/promises";
import { preferencePageId } from "../src/core/features/statuspage-import/sorry/component-parity.ts";
import { emailDecisions } from "../src/core/features/statuspage-import/sorry/email-decisions.ts";
import { exclusions } from "../src/core/features/statuspage-import/sorry/subscribers.ts";
import { readSaved } from "./sorry-saved.mjs";

async function list(directory, pageId, perPage, label) {
  const saved = await readSaved(directory, pageId, perPage).catch(() => null);
  if (!saved?.source) return { error: `Check the ${label} private copy for missing or invalid responses and the correct page and page size.` };
  const { source } = saved;
  const components = source.records.filter(row => row.kind === "group" || row.kind === "component")
    .map(row => [row.kind, row.sourceId, row.payloadHash]).sort();
  const byId = new Map(), byEmail = new Map();
  let emailSubscribers = 0, previousFile, position;
  for (const { id, email, file, exclusion, components } of emailDecisions(source)) {
    if (email && byEmail.has(email)) return { error: `Resolve repeated email addresses in the ${label} copy before comparing.` };
    if (file !== previousFile) { previousFile = file; position = 0; }
    const page = /^sorry-subscribers(?:-(\d+))?\.json$/u.exec(file);
    const row = { email, exclusion, scope: components.join(","), at: [Number(page[1] ?? 1), ++position] };
    byId.set(id, row);
    if (email) byEmail.set(email, id);
    if (!exclusion) emailSubscribers++;
  }
  return { byId, byEmail, mapping: JSON.stringify([source.sourceInfo.publicUrl, components]), totals: { subscribers: byId.size, emailSubscribers } };
}

// Compare provider identities, never array offsets. Positions let an operator
// find only the affected rows in the originals without copying their values.
export async function compareSaved(args) {
  const pageId = preferencePageId.parse(args["--page-id"]);
  const first = args["--compare-from"], last = args["--saved"];
  if (await realpath(first) === await realpath(last)) return { error: "Choose two separate private copies." };
  const earlier = await list(first, pageId, Number(args["--earlier-per-page"] ?? 500), "earlier");
  if (earlier.error) return earlier;
  const latest = await list(last, pageId, Number(args["--per-page"] ?? 500), "latest");
  if (latest.error) return latest;
  if (earlier.mapping !== latest.mapping) return { error: "Check the page origin, groups and components. The two copies do not match." };

  const changes = [];
  for (const id of new Set([...earlier.byId.keys(), ...latest.byId.keys()])) {
    const before = earlier.byId.get(id), after = latest.byId.get(id);
    const moved = (row, other) => row?.email && other.byEmail.has(row.email) && other.byEmail.get(row.email) !== id;
    const unresolved = row => row?.exclusion && exclusions[row.exclusion][0] === "unresolved";
    let kind;
    if (before && after && before.email !== after.email || moved(before, latest) || moved(after, earlier)) kind = "identity";
    else if (unresolved(before) || unresolved(after)) kind = "unresolved";
    else if (!after) kind = "absent";
    else if (!before) kind = "new";
    else if (before.exclusion !== after.exclusion) kind = after.exclusion ? "status" : "recheckPriorStop";
    else if (!after.exclusion && before.scope !== after.scope) kind = "scope";
    else continue;
    changes.push({ kind, earlier: before?.at, latest: after?.at, from: before?.exclusion, to: after?.exclusion });
  }
  return { basis: "source", lampPreferences: "unknown", earlier: earlier.totals, latest: latest.totals, changes };
}
