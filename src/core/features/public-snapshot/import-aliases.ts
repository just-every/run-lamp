import { aliasArtifactKey, isImportAliasPath, isLampPermalink, resolvePublicAddresses } from "../statuspage-import/public-addresses";
import type { PublicSnapshotSource } from "./repository";
import type { SnapshotArtifact } from "./renderer";

/** The page a Sorry address with no record here answers with (routes.ts): a page that moved from Sorry only. */
export const SORRY_MOVED_KEY = "sorry-moved.html";

/** The old addresses of records older than the retained window, in one document rather than one object each. */
export const OLDER_ALIASES_KEY = "aliases/older.json";

/** Only public records can be alias destinations: those in this generation, and older ones whose permalink the
 * archive serves. An undo removes the native record or keeps it intact; its aliases follow that decision. */
export function renderImportAliases(source: PublicSnapshotSource, incidents: Array<{ id: string; reference: string }>, maintenance: Array<{ id: string; reference: string }>, history: string, sorryMoved: () => string): SnapshotArtifact[] {
  const older = new Set<string>();
  const candidates = (source.importedPublicRecords ?? []).flatMap((record) => {
    const native = (record.targetKind === "incident" ? incidents : maintenance).find((item) => item.id === record.targetId);
    const reference = native?.reference ?? record.reference;
    if (!reference) return [];
    const target = `/${record.targetKind === "incident" ? "incidents" : "maintenance"}/${reference}`;
    if (!isLampPermalink(target)) throw new Error(`Invalid imported public permalink: ${target}`);
    if (!native) older.add(target);
    return [{ ...record, target }];
  });
  const { aliases } = resolvePublicAddresses(candidates);
  const namespaces = new Set(source.importedNamespaces ?? candidates.map((record) => record.namespace));
  // Sorry owns /history as an old address. Keep its redirect and the final
  // history document together in this generation, with no serving-time DB read.
  const historyArtifacts: SnapshotArtifact[] = namespaces.has("sorry") ? [
    { key: "history.html", body: JSON.stringify({ target: "/history/" }), contentType: "application/vnd.lamp.redirect+json" },
    { key: aliasArtifactKey("/history/"), body: history, contentType: "text/html; charset=utf-8" },
    { key: aliasArtifactKey("/notices"), body: JSON.stringify({ target: "/history/" }), contentType: "application/vnd.lamp.redirect+json" },
    { key: SORRY_MOVED_KEY, body: sorryMoved(), contentType: "text/html; charset=utf-8" },
  ] : [{ key: "history.html", body: history, contentType: "text/html; charset=utf-8" }, { key: aliasArtifactKey("/history/"), body: history, contentType: "text/html; charset=utf-8" }];
  const redirects = [...aliases].sort(([a], [b]) => a.localeCompare(b)).map(([path, { target }]) => ({ key: aliasArtifactKey(path), target }));
  const archived = redirects.filter(({ target }) => older.has(target));
  return [
    ...historyArtifacts,
    ...redirects.filter(({ target }) => !older.has(target)).map(({ key, target }) => ({ key, body: JSON.stringify({ target }), contentType: "application/vnd.lamp.redirect+json" })),
    ...(archived.length ? [{ key: OLDER_ALIASES_KEY, body: JSON.stringify(Object.fromEntries(archived.map(({ key, target }) => [key, target]))), contentType: "application/json" }] : []),
  ];
}
