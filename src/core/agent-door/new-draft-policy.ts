import { lampPrincipalGuard } from "./effect-authority";
import { ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import type { EffectGuard, EffectPolicy } from "../../../modules/agent-door/effect-types.ts";
import { peekReference } from "../shared/references/repository";
import { draftInput, readInput } from "./incident-inputs";
import { evidenceDigest, withGuard } from "./draft-evidence";

const componentsSql = `SELECT json_group_array(json(item)) AS selected FROM (
  SELECT json_array(c.id,c.name) item FROM json_each(?) ids JOIN components c ON c.id=ids.value ORDER BY ids.key)`;

type Preparation = { reference: string; guard: EffectGuard; componentSnapshot: string };
type Run = (args: Record<string, unknown>, ctx: ToolContext, preparation?: Preparation) => Promise<{result: unknown}>;

export function newDraftPolicy(run: Run, allow: (person: ToolContext["person"]) => void): EffectPolicy {
  const surfaceId = "lamp.incidents.draft.new-private";
  const selection = async (args: Record<string, unknown>, ctx: ToolContext) => {
    allow(ctx.person);
    const input = readInput(draftInput, args);
    if (input.id || !input.component_ids) throw new ToolRefusal("effect_evidence_unavailable");
    const ids = JSON.stringify(input.component_ids);
    const selected = await ctx.db.prepare(componentsSql).bind(ids).first<string>("selected");
    if (!selected || JSON.parse(selected).length !== input.component_ids.length) throw new ToolRefusal("component_not_found");
    const reference = await peekReference(ctx.db, "INC");
    return { reference, selected, ids, digest: await evidenceDigest(selected) };
  };
  return {
    surfaces: [surfaceId],
    async prepare(args, ctx) {
      const current = await selection(args, ctx);
      return { surfaceId, surface: "business-tool", operation: "ordinary", complete: true,
        effects: [{kind:"internal"}], evidence: { reference: current.reference, components: current.digest,
          public: false, scheduled: false, channels: [] } };
    },
    async execute(args, ctx, fence) {
      const current = await selection(args, ctx);
      if (fence.plan.evidence.components !== current.digest || fence.plan.evidence.reference !== current.reference) {
        throw new ToolRefusal("approval_evidence_changed");
      }
      const guard = withGuard(lampPrincipalGuard(ctx, fence), {sql: `(${componentsSql})=?`, values:[current.ids, current.selected]});
      return run(args, ctx, {reference:current.reference, componentSnapshot:current.selected, guard});
    },
  };
}
