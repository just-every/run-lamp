import { automationPublicationStatements } from "../intake/rule-repository";
import { componentNotificationStatements } from "../deliveries/component-notifications.repository";
import { COMPONENT_STATE_SEVERITY } from "../../shared/domain";
import { createUlid } from "../../shared/ids";
import { currentStateHistoryStatement } from "../components/state-history-repository";
import { publicationComponentsGuard } from "./component-claims";
import { recoverySnapshotGuard } from "./recovery-repository";
import { agentPublicationDeliveryGuard, AgentPublicationDeliveryError } from "./agent-publication.repository";
import type { IncidentPublishRecord } from "./repository";

export function assignIncidentPages(binding: D1Database, incidentId: string, pagePaths: string[]) {
  return pagePaths.filter(path => path !== "public").map(path =>
    binding.prepare("INSERT INTO incident_status_pages (incident_id, page_path) VALUES (?, ?)").bind(incidentId, path));
}

/** Update, claims, aggregate history and recipient selection share one D1 commit. */
export async function publishIncidentDraft(binding: D1Database, input: IncidentPublishRecord, recipients: D1PreparedStatement[], observeGeneration: boolean) {
  const statements = [publicationComponentsGuard(binding, input.incidentId, input.baselineComponents)];
  const automation = input.automation ? automationPublicationStatements(binding,input.automation,input.id,input.createdAt) : null;
  // Rule runs retain their approved attribution and transactional input fences.
  // Member publications must still hold authority when their D1 batch commits.
  if (automation) statements.unshift(...automation.before);
  else statements.unshift(
    binding.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN operator_roles r ON r.operator_id=o.id
      WHERE o.id=? AND o.status='active' AND (o.role IN ('owner','admin') OR (o.role='member' AND r.role='communicator')))
      THEN 1 ELSE json('Publication authority changed') END`).bind(input.authorOperatorId),
  );
  if (input.agentPublication) statements.push(
    publicationComponentsGuard(binding, input.incidentId, input.agentPublication.components),
    binding.prepare(`
      SELECT CASE WHEN EXISTS (SELECT 1 FROM incident_drafts WHERE id = ? AND incident_id = ? AND updated_at = ?
        AND author_operator_id = ? AND scheduled_publish_at IS NULL
        AND reviewed_at IS ? AND reviewed_by_operator_id IS ? AND corrects_update_id IS ?)
        AND (SELECT count(*) FROM incident_updates WHERE incident_id = ?) = ?
        THEN 1 ELSE json('Agent publication revision changed') END
    `).bind(input.id, input.incidentId, input.agentPublication.draftUpdatedAt, input.authorOperatorId, input.agentPublication.reviewedAt,
      input.agentPublication.reviewedByOperatorId, input.agentPublication.correctsUpdateId, input.incidentId, input.agentPublication.updateCount),
  );
  // A competing first publication must not replace a newly committed scope.
  if (input.firstPublication) statements.push(
    binding.prepare(`SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id = ?)
      THEN 1 ELSE json('Publication scope changed') END`).bind(input.incidentId),
    binding.prepare("UPDATE incidents SET public_hidden = ? WHERE id = ?").bind(Number(input.publicHidden), input.incidentId),
    binding.prepare("DELETE FROM incident_status_pages WHERE incident_id = ?").bind(input.incidentId),
    ...assignIncidentPages(binding, input.incidentId, input.pagePaths),
  );
  // Capture the reservation counter in the same transaction. A snapshot
  // with a higher generation must reserve before reading this committed data.
  const scopeGuard = statements.length;
  statements.push(binding.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM incidents WHERE id = ? AND public_hidden = ? AND deleted_at IS NULL)
    THEN 1 ELSE json('Publication scope changed') END
    ${observeGeneration ? ", (SELECT next_generation FROM snapshot_build_control WHERE id = 'default') AS generation" : ""}`).bind(input.incidentId, Number(input.publicHidden)));
  const notificationHistoryIds: string[] = [];
  if (input.recovery) statements.push(recoverySnapshotGuard(binding, input.incidentId, input.recovery.snapshot));
  for (const change of input.stagedChanges) {
    statements.push(change.attachmentId === null
      ? binding.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM components WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM incident_components WHERE incident_id = ? AND component_id = ?) THEN 1 ELSE json('Staged component changed') END`).bind(change.componentId, input.incidentId, change.componentId)
      : binding.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM incident_components WHERE id = ? AND incident_id = ? AND component_id = ? AND state = ? AND updated_at = ?) THEN 1 ELSE json('Staged attachment changed') END`).bind(change.attachmentId, input.incidentId, change.componentId, change.expectedState, change.expectedUpdatedAt));
  }
  for (const [componentId, count] of Object.entries(input.claimEventCounts ?? {})) statements.push(
    binding.prepare(`SELECT CASE WHEN (SELECT count(*) FROM component_claim_events WHERE component_id = ?) = ? THEN 1 ELSE json('Historical evidence changed') END`).bind(componentId, count),
  );
  statements.push(binding.prepare(`INSERT INTO incident_updates
    (id,incident_id,lifecycle,affected_audience,customer_impact,what_still_works,details,next_update_at,published_at,is_retroactive,author_operator_id,corrects_update_id,created_at,updated_at,component_changes_json,component_snapshot_json,automation_attribution,automation_receipt_id)
    VALUES ((SELECT id FROM incident_drafts WHERE id = ? AND incident_id = ?),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(input.id,input.incidentId,input.incidentId,input.lifecycle,input.affectedAudience,input.customerImpact,input.whatStillWorks,input.details,input.nextUpdateAt,input.publishedAt,input.isRetroactive ? 1 : 0,input.authorOperatorId,input.correctsUpdateId,input.createdAt,input.updatedAt,JSON.stringify(input.componentChanges),JSON.stringify(input.componentSnapshot),input.automation?.attribution ?? null,input.automation?.receiptId ?? null));
  for (const component of input.components.filter(row => !input.baselineComponents.some(baseline => baseline.id === row.id))) statements.push(
    binding.prepare(`INSERT INTO incident_components (id,incident_id,component_id,component_name,state,relationship,published_at,created_at,updated_at) VALUES (?,?,?,?,?,?,NULL,?,?)`)
      .bind(component.id,input.incidentId,component.componentId,component.componentName,component.state,component.relationship,input.createdAt,input.updatedAt),
  );
  for (const event of input.claimEvents) statements.push(
    binding.prepare(`INSERT INTO component_claim_events (id,component_id,cause_type,cause_id,state,changed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(event.id,event.componentId,event.causeType,event.causeId,event.state,event.changedAt,event.createdAt,event.updatedAt),
  );
  // A backdated publication cannot replace a newer claim in the live attachment.
  // A private incident's claim lives in its own update history and never enters
  // the deployment's public component ledger.
  const currentClaim = input.publicHidden
    ? `(SELECT json_extract(claim.value, '$.newState') FROM incident_updates u, json_each(u.component_snapshot_json) claim
      WHERE u.incident_id = incident_components.incident_id AND json_extract(claim.value, '$.componentId') = incident_components.component_id
      ORDER BY u.published_at DESC, u.created_at DESC, u.id DESC LIMIT 1)`
    : `(SELECT state FROM component_claim_events WHERE component_id = incident_components.component_id AND cause_type = 'incident' AND cause_id = incident_components.incident_id ORDER BY changed_at DESC,created_at DESC,id DESC LIMIT 1)`;
  for (const component of input.components) statements.push(
    binding.prepare(`UPDATE incident_components SET
      state = CASE WHEN (SELECT lifecycle FROM incident_updates WHERE incident_id = incident_components.incident_id ORDER BY published_at DESC,created_at DESC,id DESC LIMIT 1) = 'Resolved' THEN state ELSE COALESCE(${currentClaim}, 'Operational') END,
      relationship = ?, published_at = CASE WHEN published_at IS NULL OR published_at > ? THEN ? ELSE published_at END, updated_at = ? WHERE id = ?`)
      .bind(component.relationship,input.publishedAt,input.publishedAt,input.updatedAt,component.id),
  );
  // A correction or a further Resolved update published after the end adds words; the incident still ended when it was resolved.
  statements.push(binding.prepare(`UPDATE incidents SET
    lifecycle = (SELECT lifecycle FROM incident_updates WHERE incident_id = ? ORDER BY published_at DESC,created_at DESC,id DESC LIMIT 1),
    resolved_at = (SELECT CASE WHEN lifecycle = 'Resolved' THEN CASE WHEN ? AND incidents.lifecycle = 'Resolved' AND incidents.resolved_at IS NOT NULL THEN incidents.resolved_at ELSE published_at END ELSE NULL END FROM incident_updates WHERE incident_id = ? ORDER BY published_at DESC,created_at DESC,id DESC LIMIT 1),
    peak_impact = (SELECT value FROM json_each(?) WHERE value = incidents.peak_impact OR value = ? ORDER BY key LIMIT 1), opened_at = ?, updated_at = ? WHERE id = ?`)
    .bind(input.incidentId,Number(input.correctsUpdateId !== null || !input.isRetroactive),input.incidentId,JSON.stringify(COMPONENT_STATE_SEVERITY),input.peakImpact,input.openedAt,input.updatedAt,input.incidentId));
  if (!input.isRetroactive && !input.publicHidden) {
    for (const component of input.components) if (component.componentId) {
      const historyId = createUlid();
      notificationHistoryIds.push(historyId);
      statements.push(currentStateHistoryStatement(binding, {
        id: historyId, componentId: component.componentId, cause: { type: "incident", id: input.incidentId, operatorId: input.authorOperatorId },
        changedAt: input.publishedAt, createdAt: input.createdAt, updatedAt: input.updatedAt,
      }));
    }
  }
  // Earlier history follows the transition above, which compares with the state readers saw until now.
  for (const entry of input.historyEntries) statements.push(binding.prepare(`INSERT INTO component_state_history (id,component_id,previous_state,new_state,cause_type,cause_id,operator_id,changed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .bind(entry.id,entry.componentId,entry.previousState,entry.newState,entry.cause.type,entry.cause.id,entry.cause.operatorId,entry.changedAt,entry.createdAt,entry.updatedAt));
  if (input.recovery?.overrideReason) statements.push(
    binding.prepare(`INSERT INTO incident_internal_notes (id,incident_id,body,author_operator_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .bind(createUlid(),input.incidentId,`Recovery check overridden: ${input.recovery.overrideReason}`,input.authorOperatorId,input.createdAt,input.updatedAt),
  );
  statements.push(
    binding.prepare(`DELETE FROM incident_drafts WHERE id = ?`).bind(input.id),
    binding.prepare(`INSERT INTO audit_entries (id,entity_type,entity_id,action,operator_id,reason,payload_json,created_at,updated_at) VALUES (?,'incident-update',?,'published',?,?,?,?,?)`)
      .bind(`${input.id}-audit`,input.id,input.authorOperatorId,input.recovery?.overrideReason ?? null,JSON.stringify({ publicationOrigin: input.agentPublication ? "agent" : input.automation ? "automation" : "operator", incidentId: input.incidentId, publishedAt: input.publishedAt, correctsUpdateId: input.correctsUpdateId, componentChanges: input.componentChanges, recovery: input.recovery?.result }),input.createdAt,input.updatedAt),
    ...recipients,
    ...notificationHistoryIds.flatMap(historyId => componentNotificationStatements(binding, historyId, input.createdAt, !input.agentPublication && !input.automation, input.componentChannels)),
  );
  if(automation)statements.push(...automation.after);
  if (input.agentPublication) statements.push(agentPublicationDeliveryGuard(binding, input.id, notificationHistoryIds, input.agentPublication.recipientLimit));
  try {
    const results = await binding.batch<{ generation?: number }>(statements);
    return results[scopeGuard].results[0]?.generation ?? null;
  } catch (error) {
    if (input.agentPublication && error instanceof Error) {
      const rejection = (["paid_notification_requires_operator", "publication_audience_changed", "publication_policy_changed"] as const)
        .find(code => error.message.includes(`$[${code}`));
      if (rejection) throw new AgentPublicationDeliveryError(rejection);
    }
    throw error;
  }
}
