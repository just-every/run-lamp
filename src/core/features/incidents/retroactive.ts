/** True for an incident whose first recorded update carried a past time: it was entered as history. A past-time
 * update added later to an incident announced as it happened does not make that incident history. */
export const enteredAsHistorySql = (incidentId: string) => `COALESCE((SELECT first_recorded.is_retroactive FROM incident_updates first_recorded
  WHERE first_recorded.incident_id = ${incidentId} ORDER BY first_recorded.created_at, first_recorded.id LIMIT 1), 0) = 1`;
