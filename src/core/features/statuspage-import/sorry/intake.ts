import type { ImportPlan } from '../../../../../modules/import-kit/src/types.ts';

/** Earlier plans and uploads that omit the option retain live import semantics. */
export function sorryIntake(plan: Pick<ImportPlan, "entries">) {
  const raw = (plan.entries.find(entry => entry.source.kind === "metadata")?.source.payload as {
    raw?: { subscriberMode?: string; sourceInfo?: { pageId: string } }
  } | undefined)?.raw;
  return { inactive: raw?.subscriberMode === "inactive", pageId: raw?.sourceInfo?.pageId };
}
