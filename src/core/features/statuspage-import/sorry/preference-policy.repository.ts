import type { ToolContext } from "../../../../../modules/agent-door/types";
import type { Evidence } from "../../../../../modules/agent-door/audit";
import { decide } from "../../../../../modules/agent-door/policy/decide";
import { requireEvidence } from "./preference-evidence";

export interface Reservation {
  context: ToolContext;
  client: string;
  records: number;
  staged?: number;
}

// A larger reservation can miss a stricter rule for *smaller* calls.
// Check the actual batch privately against the admitted policy and usage.
// Never return those measures or use this check to grant access.
export async function checkReservation(db: D1Database, limits: Reservation, actual: { source: number; inactive: number }) {
  requireEvidence(actual.source <= limits.records && (limits.staged === undefined || actual.inactive <= limits.staged));
  const ctx = limits.context;
  const admission = await db.prepare(`SELECT evidence, json_extract(row,'$.revision') AS revision
    FROM agent_door_audit WHERE id=?`).bind(ctx.operationId).first<{ evidence: string; revision: number }>();
  requireEvidence(admission?.evidence && admission.revision === ctx.decidedPolicy?.revision);
  const { document, classes, usage, seed } = JSON.parse(admission.evidence) as Evidence;
  const check = (measured: typeof classes) => decide({
    document, revision: admission.revision,
    call: { seed: seed ?? ctx.seed, specialist: ctx.agent.specialist ?? null, agent: ctx.agent.id, classes: measured },
    usageToday: (rule, cls) => usage[`${rule.id}:${cls}`] ?? 0,
  });
  const reserved = check(classes);
  const needed = check(classes.map(item => ({
    ...item, facts: { ...item.facts, measure: item.class === "standard" ? actual.inactive : actual.source }
  })));
  requireEvidence(needed.classes.every(item => item.do === "autonomous" ||
    reserved.classes.some(rule => rule.class === item.class && rule.rule === item.rule && rule.do === item.do)));
}
