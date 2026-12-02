/** A used account owns current access or identifies an actor in Lamp's history.
 * An import's undo may remove an untouched account only. */
const operatorReferences: ReadonlyArray<readonly [string, string]> = [
  ["oa_bootstrap", "claim_id"], ["oa_sessions", "operator_id"],
  ["oa_tokens", "operator_id"], ["oa_tokens", "issuer_id"],
  ["oa_credentials", "operator_id"], ["oa_external_identities", "operator_id"],
  ["oa_domain_rules", "created_by"], ["oa_step_up_challenges", "operator_id"],
  ["oa_invitation_cancellations", "operator_id"], ["oa_owner_signins", "operator_id"],
  ["oa_owner_email_changes", "operator_id"], ["sign_in_people", "operator_id"],
  ["oa_local_passkeys", "operator_id"], ["oa_local_passkey_challenges", "operator_id"],
  ["audit_entries", "operator_id"], ["oa_auth_audit", "actor_id"],
  ["incident_communication_owners", "operator_id"], ["incidents", "created_by_operator_id"],
  ["incident_updates", "author_operator_id"], ["incident_internal_notes", "author_operator_id"],
  ["incident_drafts", "author_operator_id"], ["incident_drafts", "reviewed_by_operator_id"],
  ["incident_reports", "author_operator_id"], ["incident_attachments", "uploaded_by_operator_id"],
  ["incident_templates", "created_by_operator_id"], ["maintenance", "created_by_operator_id"],
  ["maintenance_notices", "author_operator_id"], ["component_standing_claims", "operator_id"],
  ["component_state_corrections", "operator_id"], ["component_state_history", "operator_id"],
  ["alert_sources", "created_by_operator_id"], ["alert_rules", "approved_by_operator_id"],
  ["alert_rule_runs", "undone_by_operator_id"], ["channel_destinations", "created_by_operator_id"],
  ["vendor_dependencies", "created_by_operator_id"], ["subscribers", "created_by_operator_id"],
  ["subscriber_intake", "operator_id"], ["report_waivers", "operator_id"],
  ["follow_up_dismissals", "operator_id"], ["social_accounts", "created_by_operator_id"],
  ["chat_links", "operator_id"], ["chat_link_codes", "operator_id"],
  ["chat_previews", "operator_id"], ["sorry_import_releases", "operator_id"],
];

export function operatorInUse(reference: "candidate.value" | "candidate.id") {
  const predicates = operatorReferences.map(([table, column]) => `EXISTS(SELECT 1 FROM ${table} WHERE ${column}=${reference})`);
  const join = (start: number, end: number): string => {
    if (end - start === 1) return predicates[start];
    const middle = start + Math.floor((end - start) / 2);
    return `(${join(start, middle)} OR ${join(middle, end)})`;
  };
  return join(0, predicates.length);
}
