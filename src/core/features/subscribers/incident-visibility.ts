/** A verified general Statuspage notice stays public while it has no
 * attachments. New attachments re-enter the ordinary component visibility rule. */
export function publicPageWideSql(incident: string) {
  return `(${incident}.statuspage_page_wide=1 AND NOT EXISTS(SELECT 1 FROM incident_components any_attachment WHERE any_attachment.incident_id=${incident}.id))`;
}

export function publicIncidentSubscriptionSql(incident = "i") {
  return `${incident}.deleted_at IS NULL AND ${incident}.public_hidden = 0
    AND EXISTS(SELECT 1 FROM incident_updates public_update WHERE public_update.incident_id=${incident}.id)
    AND (${publicPageWideSql(incident)} OR EXISTS(SELECT 1 FROM incident_components public_attachment
      LEFT JOIN components public_component ON public_component.id=public_attachment.component_id
      WHERE public_attachment.incident_id=${incident}.id AND public_attachment.published_at IS NOT NULL
        AND ((public_attachment.component_id IS NULL AND public_attachment.detached_internal=0) OR public_component.internal=0)))`;
}
