import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index';
import type { NativeValue } from './rows';
import { isLampPermalink, resolvePublicAddresses, sourceFeedPaths, type PublicAddressCandidate } from './public-addresses';

export interface CutoverPreview {
  source?: string;
  subscriberMode?: "inactive" | "live";
  readerGaps?: string[];
  rows: Array<{ address: string; path: string; target: string }>;
  total: number;
  unavailable: string[];
  feeds: string[];
  /** All carried subscriptions still on the page, including pending and inactive ones. */
  subscribers: number;
  /** Older saved browser previews carried only active email subscriptions. */
  inactiveSubscribers?: number;
}
export function sourceReaderGaps(namespace: string) {
  if (namespace === 'sorry') return ["Sorry public JSON readers under /api/v1/ are not served by Lamp. Update them to /api/public/status. Sorry feeds are not a complete history export; use Lamp’s /feed.atom after moving."];
  if (namespace === 'instatus') return ["Instatus public JSON /summary.json, /v3/summary.json and /v3/components.json are not served by Lamp. Update API readers to Lamp's native /api/public/status format."];
  return namespace === 'betterstack' ? ["Better Stack public JSON /index.json is not served by Lamp. Update JSON readers to /api/public/v1/. The RSS feed at /feed is served, with Lamp's own item IDs, so a feed reader may list earlier incidents once more."] : ["Statuspage /api/v2/ read endpoints, /history.rss and /history.atom are served. Existing /embed/script.js tags serve Lamp’s floating notice on the moved hostname; allow the embedding website in Settings. Scheduled start and completion switches carry across. Verifying appears as In progress in Lamp, with its original update label. Imported webhooks use the Statuspage body format. Component automation email addresses remain unavailable."];
}
export function cutoverAddresses(records: PublicAddressCandidate[]) {
  const { aliases, unavailable } = resolvePublicAddresses(records);
  const rows = [...aliases].map(([path, row]) => ({ path, address: row.address, target: row.target }));
  return { rows: rows.slice(0, 25), total: rows.length, unavailable };
}
export function cutoverFromPlan(plan: ImportPlan): CutoverPreview {
  const records = plan.entries.filter(entry => !entry.erased).flatMap(entry => entry.effects.flatMap(effect => {
    if (!['incident', 'maintenance'].includes(effect.targetKind)) return [];
    const tables = (effect.value as unknown as NativeValue).tables;
    const native = tables[effect.targetKind === 'incident' ? 'incidents' : 'maintenance']?.[0];
    const target = `/${effect.targetKind === 'incident' ? 'incidents' : 'maintenance'}/${native?.reference}`;
    if (!isLampPermalink(target)) return [];
    return [{ namespace: entry.source.namespace, sourceId: entry.source.sourceId, targetId: effect.targetId, targetKind: effect.targetKind, target, publicAddresses: (entry.source.payload as { publicAddresses?: string[] }).publicAddresses, shortlink: (entry.source.payload as { raw?: { shortlink?: unknown } }).raw?.shortlink }];
  }));
  const subscribers = plan.entries.filter(entry => !entry.erased).flatMap(entry => entry.effects)
    .filter(effect => effect.targetKind === 'subscriber')
    .flatMap(effect => (effect.value as unknown as NativeValue).tables.subscribers);
  return { source: plan.namespace, readerGaps: sourceReaderGaps(plan.namespace), ...cutoverAddresses(records), feeds: [...new Set(plan.entries.flatMap(entry => sourceFeedPaths[entry.source.namespace] ?? []))], subscribers: subscribers.length, inactiveSubscribers: subscribers.filter(row => row.state !== 'active').length };
}
