import { lampPrincipalGuard } from "./effect-authority";
import { ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import type { EffectGuard, EffectPolicy } from "../../../modules/agent-door/effect-types.ts";
import type { IncidentRepository } from "../features/incidents/repository";
import type { IncidentView } from "../features/incidents/service";
import { draftEditEvidence, type draftWording } from "./edit-draft-policy";
import { peekReference } from "../shared/references/repository";
import { draftInput, readInput } from "./incident-inputs";
import { evidenceDigest, withGuard } from "./draft-evidence";

const componentsSql = `SELECT json_group_array(json(item)) AS selected FROM (
  SELECT json_array(c.id,c.name) item FROM json_each(?) ids JOIN components c ON c.id=ids.value ORDER BY ids.key)`;

export type DraftCommit = { create: NonNullable<Parameters<IncidentRepository["create"]>[5]> } |
  { edit: EffectGuard; wording: ReturnType<typeof draftWording> };
type Run = (args: Record<string, unknown>, ctx: ToolContext, commit: DraftCommit) => Promise<{ result: unknown }>;

export function incidentDraftPolicy(run: Run, allow: (person: ToolContext["person"]) => void,
  existing: (id: string, revision: string, author: string) => Promise<IncidentView>): EffectPolicy {
  const newSurface = "lamp.incidents.draft.new-private";
  const editSurface = "lamp.incidents.draft.edit-private";
  const selection = async (componentIds: string[], ctx: ToolContext) => {
    const ids = JSON.stringify(componentIds);
    const selected = await ctx.db.prepare(componentsSql).bind(ids).first<string>("selected");
    if (!selected || JSON.parse(selected).length !== componentIds.length) throw new ToolRefusal("component_not_found");
    const reference = await peekReference(ctx.db, "INC");
    return { reference, selected, ids, digest: await evidenceDigest(selected) };
  };
  return {
    surfaces: [newSurface, editSurface],
    async prepare(args, ctx) {
      allow(ctx.person);
      const input = readInput(draftInput, args);
      if (input.id) {
        const edit = await draftEditEvidence(input, ctx, await existing(input.id, input.revision!, ctx.person.id));
        return { surfaceId: editSurface, surface: "business-tool", operation: "ordinary", complete: true,
          effects: edit.soleCopy
            ? [{ kind: "remove", retention: "sole-copy", removingResource: `${ctx.origin}/incidents/${input.id}/drafts/${input.revision}` }]
            : [{ kind: "internal" }],
          evidence: { incident: input.id, revision: input.revision,
            retention: edit.digest, public: false, scheduled: false, channels: [] } };
      }
      const current = await selection(input.component_ids!, ctx);
      return { surfaceId: newSurface, surface: "business-tool", operation: "ordinary", complete: true,
        effects: [{kind:"internal"}], evidence: { reference: current.reference, components: current.digest,
          public: false, scheduled: false, channels: [] } };
    },
    async execute(args, ctx, fence) {
      allow(ctx.person);
      const input = readInput(draftInput, args);
      const principal = lampPrincipalGuard(ctx, fence);
      if (input.id) {
        const edit = await draftEditEvidence(input, ctx, await existing(input.id, input.revision!, ctx.person.id));
        if (fence.plan.surfaceId !== editSurface || fence.plan.evidence.incident !== input.id ||
          fence.plan.evidence.revision !== input.revision || fence.plan.evidence.retention !== edit.digest) {
          throw new ToolRefusal("approval_evidence_changed");
        }
        return run(args, ctx, { edit: withGuard(principal, edit.guard), wording: edit.wording });
      }
      const current = await selection(input.component_ids!, ctx);
      if (fence.plan.surfaceId !== newSurface || fence.plan.evidence.components !== current.digest ||
        fence.plan.evidence.reference !== current.reference) {
        throw new ToolRefusal("approval_evidence_changed");
      }
      const guard = withGuard(principal, {sql: `(${componentsSql})=?`, values:[current.ids, current.selected]});
      return run(args, ctx, { create: { reference: current.reference, componentSnapshot: current.selected, guard } });
    },
  };
}
