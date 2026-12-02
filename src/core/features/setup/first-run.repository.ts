import { createUlid, nowIso } from "../../shared/ids";
import { FIRST_RUN_LEASE_MS } from "../overview/repository";
import type { companyContent } from "./company-content";

const catalogUntouched = `NOT EXISTS (SELECT 1 FROM components)
  AND NOT EXISTS (SELECT 1 FROM component_groups)
  AND NOT EXISTS (SELECT 1 FROM audit_entries WHERE entity_type IN ('component','component-group') AND action='deleted')`;
const completed = "EXISTS (SELECT 1 FROM setup_readiness WHERE step='first-run')";
const ownerPublishing = `EXISTS (SELECT 1 FROM setup_readiness WHERE step='first-run-publishing'
  AND checked_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-${FIRST_RUN_LEASE_MS / 1000} seconds'))`;
const busyMessage = "The owner is publishing the status page. Retry company setup after publication.";
const installerAudits = "FROM audit_entries WHERE entity_type='page-settings' AND entity_id='default' AND action='first_run.applied'";
const catalogueStaged = `EXISTS (SELECT 1 ${installerAudits} AND json_extract(payload_json,'$.finishSetup')=1)`;

type Phase = "owner" | "publishing" | "catalogue" | "contact" | "new";
const phaseQuery = `SELECT CASE
  WHEN ${completed} THEN 'owner'
  WHEN ${ownerPublishing} THEN 'publishing'
  WHEN ${catalogueStaged} THEN 'catalogue'
  WHEN EXISTS (SELECT 1 ${installerAudits}) THEN 'contact'
  ELSE 'new' END AS phase FROM page_settings WHERE id='default'`;

function checkedPhase(phase?: Phase | null) {
  if (phase === "publishing") throw new Error(busyMessage);
  if (!phase) throw new Error("Initialize Lamp’s page settings before applying company content.");
  return phase;
}

export function createFirstRunRepository(db: D1Database) {
  return {
    async phase() {
      return checkedPhase(await db.prepare(phaseQuery).first<Phase>("phase"));
    },
    async stage({ components, supportEmail, contactUrl }: ReturnType<typeof companyContent>) {
      const at = nowIso();
      const attempt = createUlid();
      const rows = JSON.stringify(components.map(component => ({
        ...component, id: createUlid(), eventId: createUlid(), historyId: createUlid(),
      })));

      // Claim and writes share a D1 transaction. After a failed publication
      // another isolate can publish these same rows, never stage them twice.
      const missingEmail = `json_type(theme, '$.publicFooter.supportEmail') IS NULL
        AND NOT EXISTS (SELECT 1 ${installerAudits} AND json_extract(payload_json,'$.supportEmail')=1)`;
      const missingUrl = "json_type(theme, '$.publicFooter.contactUrl') IS NULL";
      const audit = db.prepare(`INSERT INTO audit_entries
          (id,entity_type,entity_id,action,operator_id,reason,payload_json,created_at,updated_at)
        SELECT ?1,'page-settings','default','first_run.applied',NULL,'Company details supplied by the installer',
          json_object('recordName','Company status page', 'finishSetup',?2>0,
            'components',CASE WHEN ${catalogUntouched} THEN ?2 ELSE 0 END,
            'supportEmail',?3 <> '' AND ${missingEmail},
            'contactUrl',?4 <> '' AND ${missingUrl}),?5,?5
        FROM page_settings WHERE id='default' AND NOT ${completed} AND NOT ${ownerPublishing} AND NOT ${catalogueStaged}
          AND (?2>0 OR (?3<>'' AND ${missingEmail} AND NOT EXISTS (SELECT 1 ${installerAudits})))`)
        .bind(attempt, components.length, supportEmail, contactUrl, at);

      const insertComponents = db.prepare(`INSERT INTO components
          (id,name,description,display_order,page_order,created_at,updated_at)
        SELECT value->>'$.id',value->>'$.name',value->>'$.description',key,key,?1,?1
        FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM audit_entries
          WHERE id=?3 AND json_extract(payload_json,'$.components') > 0)`).bind(at, rows, attempt);
      // Native creation records the initial standing claim and state history.
      const insertedRows = "FROM json_each(?2) JOIN components c ON c.id=value->>'$.id'";
      const events = db.prepare(`INSERT INTO component_claim_events
          (id,component_id,cause_type,state,changed_at,created_at,updated_at)
        SELECT value->>'$.eventId',c.id,'standing-claim','Operational',?1,?1,?1 ${insertedRows}`).bind(at, rows);
      const history = db.prepare(`INSERT INTO component_state_history
          (id,component_id,previous_state,new_state,cause_type,changed_at,created_at,updated_at)
        SELECT value->>'$.historyId',c.id,'Operational','Operational','standing-claim',?1,?1,?1 ${insertedRows}`).bind(at, rows);
      const contacts = Object.entries({ supportEmail, contactUrl }).map(([field, value]) =>
        db.prepare(`UPDATE page_settings SET theme=json_set(theme, '$.publicFooter.${field}', ?1), updated_at=?2
          WHERE id='default' AND EXISTS (SELECT 1 FROM audit_entries
            WHERE id=?3 AND json_extract(payload_json,'$.${field}') = 1)`).bind(value, at, attempt));
      const batch = await db.batch<{ phase: Phase }>([audit, insertComponents, events, history, ...contacts, db.prepare(phaseQuery)]);
      return checkedPhase(batch.at(-1)?.results[0]?.phase);
    },
    async complete() {
      const result = await db.prepare(`INSERT INTO setup_readiness (step, evidence_key, checked_at)
        SELECT 'first-run', 'complete', ? WHERE NOT ${completed} AND NOT ${ownerPublishing}`).bind(nowIso()).run();
      // An owner can start or finish publishing while the installer waits for
      // its snapshot. Only a durable completion lets rer consume its marker.
      if (!result.meta.changes && !await db.prepare(`SELECT 1 WHERE ${completed}`).first()) throw new Error(busyMessage);
    },
  };
}
