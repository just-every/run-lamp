import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { canonical } from "../../../modules/agent-door/policy/document.ts";
import { evidenceDigest } from "./draft-evidence.ts";
import { lampPrincipalGuard } from "./effect-authority.ts";

export function withReadEffect(tool: ToolDefinition & { scope: "lamp:read"; readOnly: true }): ToolDefinition {
  return {
    ...tool,
    effectPolicy: {
      surfaces: [tool.name],
      async prepare(args, ctx) {
        const { result } = await tool.run(args, ctx);
        return {
          surfaceId: tool.name, surface: "business-tool", operation: "ordinary", complete: true,
          effects: [{ kind: "internal" }], evidence: { resultDigest: await evidenceDigest(canonical(result)) },
        };
      },
      async execute(args, ctx, fence) {
        const value = await tool.run(args, ctx);
        if (await evidenceDigest(canonical(value.result)) !== fence.plan.evidence.resultDigest) {
          throw new ToolRefusal("approval_evidence_changed");
        }
        // Verify current authority after loading the result and before returning it.
        const guard = lampPrincipalGuard(ctx, fence);
        const allowed = await ctx.db.prepare(`SELECT 1 AS allowed WHERE (${guard.sql})`)
          .bind(...guard.values).first<number>("allowed");
        if (allowed !== 1) throw new ToolRefusal("approval_evidence_changed");
        return value;
      },
    },
  };
}
