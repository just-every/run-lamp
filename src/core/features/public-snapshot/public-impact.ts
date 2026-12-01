import { COMPONENT_STATE_SEVERITY } from "../../shared/domain";

const severity = JSON.stringify(COMPONENT_STATE_SEVERITY);

/** The retained peak (`incidents.peak_impact`) counts every attachment, internal ones included. A public reader
 * sees severity only from components the public page shows (COMP-005): when an incident has an internal
 * attachment, its public peak is the most severe state its visible components ever claimed or hold now.
 * Incidents without internal attachments keep the retained peak unchanged. `incident` names the incidents row. */
export function publicPeakImpactSql(incident: string) {
  return `(CASE WHEN EXISTS(SELECT 1 FROM incident_components pa LEFT JOIN components pc ON pc.id=pa.component_id WHERE pa.incident_id=${incident}.id AND ((pa.component_id IS NULL AND pa.detached_internal=1) OR pc.internal=1))
    THEN (SELECT s.value FROM json_each('${severity}') s WHERE s.value IN (
      SELECT e.state FROM component_claim_events e JOIN components ec ON ec.id=e.component_id WHERE e.cause_type='incident' AND e.cause_id=${incident}.id AND ec.internal=0
      UNION ALL SELECT va.state FROM incident_components va LEFT JOIN components vc ON vc.id=va.component_id WHERE va.incident_id=${incident}.id AND va.published_at IS NOT NULL AND ((va.component_id IS NULL AND va.detached_internal=0) OR vc.internal=0)
    ) ORDER BY s.key LIMIT 1)
    ELSE ${incident}.peak_impact END)`;
}
