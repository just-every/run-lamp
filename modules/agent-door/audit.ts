import { retire } from './retired-refs.ts'
import { restrictDecision } from './company-policy.ts'
import { canonical } from './policy/document.ts'
import { decide, scopeMatches, type PolicyCall } from './policy/decide.ts'
import type { Rule, PolicyDocument } from './policy/document.ts'
import type { ClassId } from './policy/catalogue.ts'
import type { ApprovalDisplaySummary, CallResult, ClassAndFacts, CompanyPolicyDecision, DecisionMeta, NativeTarget, Principal, Runtime } from './types.ts'
import { preparedBy } from './people.ts'

export interface AuditRow {
  tombstone?: import('./erasure.ts').Tombstone
  role?: string
  authority?: 'none'
  company_policy?: CompanyPolicyDecision
  sequence?: number; id: string; at: string; door: 'mcp' | 'embedded'; agent: Principal['agent']; sponsor: { id: string; name: string }; label: string
  operation_id: string; scopes: string[]; client_id: string | null
  continuation_item_id?: string
  consent: string | null; tool: string; resource: string | NativeTarget | null; decision_id: string | null; classes: ClassAndFacts[]; revision: number | null; rules: Array<{ class: string; rule: string | null; do: string }>
  decision: string; outcome: 'running' | 'done' | 'refused' | 'pending' | 'failed' | 'replayed'; code: string | null
  approval: { id: string; by: string[] } | null; review: { id: string; by: string | null } | null
  idempotency_key: string | null; trace: string | null; ignored_arguments: string[]; replay_of: string | null
  resources?: string[]; resource_count?: number
  classification_refusal?: string
}
export interface Evidence { reviewSummary?: ApprovalDisplaySummary; seed?: string; effect?: import('./effect-types.ts').EffectBinding; company_policy?: CompanyPolicyDecision; document: PolicyDocument; usage: Record<string, number>; classes: ClassAndFacts[]; result: string; rules: unknown }
/** Rules scope to the seed's catalogue listing identity. A rule naming the tool
 * namespace was written for this same seed, so it keeps its scope. */
export const policySeed = (rt: Runtime) => rt.options.policySeed ?? rt.options.seed
function receiverRules<T extends PolicyDocument | null>(rt: Runtime, document: T, seed: string): T {
  if (!document || seed === rt.options.seed) return document
  return { ...document, rules: document.rules.map(rule => rule.seed === rt.options.seed ? { ...rule, seed } : rule) }
}
export function decidePolicy(rt: Runtime, input: { document: PolicyDocument | null; revision: number | null; call: Omit<PolicyCall, 'seed'>; usageToday: (rule: Rule, cls: ClassId) => number }, seed = policySeed(rt)) {
  return decide({ ...input, document: receiverRules(rt, input.document, seed), call: { ...input.call, seed } })
}
export function newAudit(rt: Runtime, principal: Principal, tool: string, door: AuditRow['door'], trace: unknown): AuditRow {
  const id = crypto.randomUUID()
  return { id, role: principal.person.role, operation_id: principal.operationId ?? id, scopes: [...principal.scopes], client_id: principal.clientId ?? null, at: new Date(rt.now()).toISOString(), door, agent: { ...principal.agent, specialist: principal.agent.specialist ?? null }, sponsor: { id: principal.person.id, name: principal.person.name }, label: preparedBy(principal).label,
    ...(principal.continuationItemId === undefined ? {} : { continuation_item_id: principal.continuationItemId }),
    consent: principal.consent ?? null, tool, resource: null, decision_id: null, classes: [], revision: null, rules: [], decision: 'none', outcome: 'refused', code: null, approval: null, review: null, idempotency_key: null,
    trace: typeof trace === 'string' ? trace.slice(0, 512) : null, ignored_arguments: [], replay_of: null }
}
export function recordDecision(row: AuditRow, decision: DecisionMeta) {
  if (decision.company_policy) row.company_policy = decision.company_policy
  row.revision = decision.revision; row.decision = decision.disposition
  row.classes = decision.classes.map(item => ({ class: item.class as ClassId, facts: item.facts as ClassAndFacts['facts'] }))
  row.rules = decision.classes.map(({ class: cls, rule, do: action }) => ({ class: cls, rule, do: action }))
}
export async function auditInsert(rt: Runtime, row: AuditRow, evidence?: Evidence, guard?: string) {
  const [storedRow, storedEvidence] = await Promise.all([retire(rt.options.db, row), evidence ? retire(rt.options.db, evidence) : { sql: '?', value: null }])
  return rt.options.db.prepare(`INSERT INTO agent_door_audit(id,at,agent,classes,row,evidence) SELECT ?,?,?,?,${storedRow.sql},${storedEvidence.sql} WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL)${guard ? ' AND EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=?)' : ''}`)
    .bind(row.id, row.at, row.agent.id, JSON.stringify(row.classes.map(item => item.class)), storedRow.value, storedEvidence.value, row.operation_id, row.decision_id, ...(guard ? [guard] : []))
}
export async function audit(rt: Runtime, row: AuditRow, evidence?: Evidence, preserveDone = false) {
  const [storedRow, storedEvidence] = await Promise.all([retire(rt.options.db, row), evidence ? retire(rt.options.db, evidence) : { sql: '?', value: null }])
  await rt.options.db.prepare(`INSERT INTO agent_door_audit(id,at,agent,classes,row,evidence) SELECT ?,?,?,?,${storedRow.sql},${storedEvidence.sql} WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL) ON CONFLICT(id) DO UPDATE SET classes=excluded.classes,row=excluded.row,evidence=excluded.evidence WHERE json_extract(agent_door_audit.row,'$.tombstone') IS NULL${preserveDone && row.outcome !== 'done' ? " AND json_extract(agent_door_audit.row,'$.outcome') IS NOT 'done'" : ''}`)
    .bind(row.id, row.at, row.agent.id, JSON.stringify(row.classes.map(item => item.class)), storedRow.value, storedEvidence.value, row.operation_id, row.decision_id).run()
}
export function outcomeRow(row: AuditRow, result: import('./types.ts').CallResult) {
  if (result.decision) recordDecision(row, result.decision)
  if (row.outcome !== 'replayed' && row.outcome !== 'failed') row.outcome = result.code === 'output_invalid' || result.code === 'execution_failed' ? 'failed' : result.outcome
  if (row.outcome === 'done' && result.resources) {
    row.resources = result.resources.map(link => link.uri).filter(uri => typeof uri === 'string')
    row.resource_count = row.resources.length
  }
  row.code = result.code ?? null
  row.approval = result.approval ? { id: result.approval.id, by: (result.receipt?.approved_by as string[]) ?? [] } : typeof result.receipt?.approval_id === 'string' ? {id:result.receipt.approval_id, by:(result.receipt.approved_by as string[]) ?? []} : null
  row.review = result.review ? { id: result.review.id, by: null } : null
}
export async function recoverAudit(rt: Runtime, id: string, result: import('./types.ts').CallResult, committed = false) {
  const record = await rt.options.db.prepare('SELECT row,evidence FROM agent_door_audit WHERE id=?').bind(id).first<{ row: string; evidence: string | null }>()
  if (!record) throw new Error('audit_missing')
  const row: AuditRow = JSON.parse(record.row)
  if (committed && result.outcome === 'done' && row.outcome === 'failed' && row.code === 'execution_failed') row.outcome = 'running'
  if (row.outcome !== 'running') return
  outcomeRow(row, result)
  await audit(rt, row, record.evidence ? JSON.parse(record.evidence) : undefined)
}

interface MutationReplay { request: AuditRow; original: AuditRow; result: CallResult }

/** The pipeline has matched the claim and obtained a completed mutation result.
 * The reservation alone never proves completion. An approval charges its
 * execution, not the hold, and a continuation charges just its own item. */
async function receiptCharge(rt: Runtime, principal: Principal, { request, original, result }: MutationReplay) {
  const decision = result.decision
  if (result.outcome !== 'done' || !request.idempotency_key || original.tombstone ||
      decision?.id !== original.id || decision.revision !== original.revision || original.revision !== request.revision ||
      original.tool !== request.tool || original.door !== request.door || original.idempotency_key !== request.idempotency_key ||
      original.agent.id !== principal.agent.id || original.agent.specialist !== request.agent.specialist ||
      original.sponsor.id !== principal.person.id || original.client_id !== request.client_id || original.consent !== request.consent ||
      !original.scopes?.every(scope => principal.scopes.includes(scope))) return null

  const approval = original.approval?.id
  if (approval) {
    if (decision.disposition !== 'approval' || !result.execution_id || result.approval?.id !== approval || result.receipt?.approval_id !== approval ||
        result.receipt.decision_id !== original.id) return null
  } else if (result.execution_id || result.approval || decision.disposition === 'approval') return null

  const id = result.execution_id ?? original.id
  const charge = await rt.options.db.prepare(`SELECT a.row,u.classes FROM agent_door_usage u
    JOIN agent_door_audit a ON a.id=u.decision_id AND a.evidence IS NOT NULL
    WHERE u.decision_id=? AND u.seed=? AND u.agent=? AND u.specialist IS ?`)
    .bind(id, policySeed(rt), principal.agent.id, principal.agent.specialist ?? null).first<{ row: string; classes: string }>()
  if (!charge) return null
  const execution: AuditRow = JSON.parse(charge.row)
  const facts = canonical(original.classes)
  if (execution.tombstone || execution.id !== id || execution.operation_id !== original.operation_id ||
      execution.decision_id !== (approval ? original.id : null) || execution.approval?.id !== approval ||
      execution.revision !== original.revision || execution.tool !== original.tool ||
      execution.idempotency_key !== original.idempotency_key || execution.agent.id !== original.agent.id ||
      execution.sponsor.id !== original.sponsor.id || execution.client_id !== original.client_id || execution.consent !== original.consent ||
      canonical(execution.classes) !== facts || canonical(JSON.parse(charge.classes)) !== facts ||
      canonical(decision.classes.map(({ class: cls, facts }) => ({ class: cls, facts }))) !== facts) return null
  return id
}

export async function usage(rt: Runtime, document: PolicyDocument, principal: Principal, replay?: MutationReplay) {
  const day = Math.floor(rt.now() / 86400000) * 86400000
  // decide adds the full effect facts to these sums. Count a matching charge
  // once, preserving every other reservation and the ledger itself.
  const charged = replay && document.rules.some(rule => rule.max_per_day !== undefined)
    ? await receiptCharge(rt, principal, replay) : null
  const rows = (await rt.options.db.prepare(`SELECT seed,specialist,agent,classes FROM agent_door_usage
    WHERE at>=? AND at<? AND (? IS NULL OR decision_id IS NOT ?)`)
    .bind(day, day + 86400000, charged, charged)
    .all<{ seed: string; specialist: string | null; agent: string; classes: string }>()).results
  const sums: Record<string, number> = {}, seed = policySeed(rt)
  for (const row of rows) if (row.seed === rt.options.seed) row.seed = seed
  for (const rule of receiverRules(rt, document, seed).rules) for (const cls of [...new Set([...rt.tools.flatMap(tool => tool.classes), ...rt.options.resources?.flatMap(resource => resource.classes) ?? []])]) {
    const key = `${rule.id}:${cls}`
    if (key in sums) continue
    sums[key] = rows.reduce((sum, row) => sum + (JSON.parse(row.classes) as ClassAndFacts[]).filter(item => item.class === cls && scopeMatches(rule, row, item.facts)
      && (typeof rule.max_per_day !== 'object' || item.facts.currency === rule.max_per_day.currency)).reduce((total, item) => total + item.facts.measure, 0), 0)
  }
  return sums
}
export const usageToday = (sums: Record<string, number>) => (rule: Rule, cls: ClassId) => sums[`${rule.id}:${cls}`] ?? 0
export async function auditPage(rt: Runtime, url: URL) {
  const rows = (await rt.options.db.prepare('SELECT sequence,row,evidence FROM agent_door_audit WHERE sequence>? ORDER BY sequence LIMIT 200').bind(Number(url.searchParams.get('after')) || 0).all<{ sequence: number; row: string; evidence: string | null }>()).results
  let differs = 0
  const visible = []
  for (const record of rows) {
    const row: AuditRow = { ...JSON.parse(record.row), sequence: record.sequence }
    if (url.searchParams.get('agent') && row.agent.id !== url.searchParams.get('agent')) continue
    if (url.searchParams.get('class') && !row.classes.some(item => item.class === url.searchParams.get('class'))) continue
    if (record.evidence) {
      const evidence: Evidence = JSON.parse(record.evidence)
      const result = decidePolicy(rt,{ document: evidence.document, revision: row.revision, call: { specialist: row.agent.specialist ?? null, agent: row.agent.id, classes: evidence.classes }, usageToday: usageToday(evidence.usage) },evidence.seed ?? rt.options.seed)
      const effective = restrictDecision(result, evidence.company_policy)
      if (canonical(row.company_policy ?? null) !== canonical(evidence.company_policy ?? null) || effective.result !== row.decision || effective.result !== evidence.result || JSON.stringify(result.classes) !== JSON.stringify(evidence.rules) || JSON.stringify(result.classes) !== JSON.stringify(row.rules)) differs++
    }
    if (row.approval) {
      const item = await rt.options.db.prepare('SELECT approvals FROM agent_door_approvals WHERE id=?').bind(row.approval.id).first<{ approvals: string }>()
      row.approval.by = item ? [...new Set((JSON.parse(item.approvals) as Array<{ person: string }>).map(item => item.person))] : []
    }
    if (row.review) row.review.by = (await rt.options.db.prepare('SELECT marked_by FROM agent_door_reviews WHERE id=?').bind(row.review.id).first<{ marked_by: string | null }>())?.marked_by ?? null
    visible.push(row)
  }
  return { rows: visible, cursor: rows.length ? String(rows.at(-1)!.sequence) : url.searchParams.get('after') ?? null, differs_from_policy: differs }
}
