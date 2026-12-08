import { settingsEffectAuthority, ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import type { EffectGuard } from "../../../modules/agent-door/effect-types.ts";
import type { Trust } from "../../../modules/agent-door/types.ts";
import { withGuard } from "./draft-evidence";

export function lampEffectAuthority(db: D1Database, trust: Trust | null) {
  return async (business: string, installation: string) => {
    if (!trust) return null;
    const pairing = await settingsEffectAuthority(db, trust)(business, installation);
    if (!pairing) return null;
    const native = await db.prepare("SELECT id,version FROM lamp_sign_in_owner").first<{id:string; version:number}>();
    if (!native) return null;
    return { owner: pairing.owner, receiverOwnerId: native.id, guard: withGuard(pairing.guard, {
      sql: "EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=? AND version=?)",
      values: [native.id, native.version],
    }) };
  };
}

export function lampPrincipalGuard(ctx: ToolContext, guard: EffectGuard): EffectGuard {
  const grant = ctx.grant;
  if (!grant) throw new ToolRefusal("effect_principal_unavailable");
  return withGuard(guard, {
    sql: `EXISTS(SELECT 1 FROM oa_operators o JOIN bs_settings b
      WHERE b.singleton=1 AND b.stopped=0 AND o.status='active' AND o.id=? AND lower(o.email)=lower(?)
      AND ((b.owner_id=? AND EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=o.id))
        OR (b.owner_id<>? AND EXISTS(SELECT 1 FROM bs_team t WHERE t.business_id=?
          AND t.operator_id=o.id AND t.state<>'conflict'))))`,
    values:[ctx.person.id,grant.email,grant.subject,grant.subject,grant.subject],
  });
}
