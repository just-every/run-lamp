import { invalidateTransfersStatements, redactionStatements } from "@runeditrun/rer/modules/portability/journal";
import { agentErasureStatements, operatorPolicyRefs, type AgentArtifactMap, type Tombstone } from "../../../../modules/agent-door/index.ts";

// Only exact native operator IDs and addresses select an operator's evidence.
// Policy references travel through the retirement mechanism separately.
const subjectText = "CAST(subject.value AS TEXT)";
const tokenCharacters = "'[A-Za-z0-9_@.+-]'";
const boundary = (position: string, direction: number) =>
  `(substr(text,${position},1) NOT GLOB ${tokenCharacters}
    OR (substr(text,${position},1)='.' AND substr(text,(${position})+(${direction}),1) NOT GLOB ${tokenCharacters}))`;

function mentions(table: string, columns: string[]) {
  const contains = columns.map(name => {
    const column = `${table}.${name}`;
    return `EXISTS(
      WITH RECURSIVE hits(text,source,pos) AS (
        SELECT content.value,${subjectText},instr(content.value,${subjectText})
        FROM json_tree(CASE WHEN json_valid(${column}) THEN ${column} ELSE json_quote(${column}) END) content
        WHERE content.type='text' AND instr(content.value,${subjectText})>0
        UNION ALL
        SELECT text,source,pos+instr(substr(text,pos+1),source)
        FROM hits WHERE pos>0 AND instr(substr(text,pos+1),source)>0
      )
      SELECT 1 FROM hits WHERE pos>0 AND ${boundary("pos-1", -1)} AND ${boundary("pos+length(source)", 1)}
        AND NOT (pos>7 AND substr(text,pos-7,7)='person:')
    )`;
  });
  return `EXISTS(SELECT 1 FROM json_each(?1) subject WHERE subject.type='text' AND length(subject.value)>0 AND (${contains.join(" OR ")}))`;
}

const calls = mentions("agent_door_calls", ["key", "outcome"]);
const approvals = mentions("agent_door_approvals", ["saved", "approvals", "result"]);
const reviews = mentions("agent_door_reviews", ["saved", "marked_by"]);
const audit = mentions("agent_door_audit", ["row", "evidence"]);
const decisions = `SELECT decision_id FROM agent_door_calls WHERE ${calls}
  UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals WHERE ${approvals}
  UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_reviews WHERE ${reviews}
  UNION SELECT id FROM agent_door_audit WHERE ${audit}`;
const match = (sql: string) => ({ sql, params: ["values"] });

export const operatorAgentArtifacts: AgentArtifactMap = { artifacts: [
  { table: "agent_door_access_revocations", columns: ["issuer", "origin", "business", "installation_id", "token_id", "token_exp"],
    unrelated: "Scoped bearer denials carry no operator identity or signing evidence and survive operator erasure." },
  { table: "agent_door_receiver_qualifications", columns: ["id", "business_id", "installation_id", "seed", "scope", "statement_json", "withdrawn_at"],
    unrelated: "Native operator erasure redacts matching enrollment statements and withdraws authority in its own transaction." },
  { table: "agent_door_effect_head", columns: ["id", "business", "installation", "seq", "revision", "authority", "iat"],
    unrelated: "The installation policy head contains Business and installation identity, sequence, revision, time and policy hashes." },
  { table: "agent_door_state", columns: ["id", "envelope", "local_document", "local_revision", "local_paused", "decision_lock", "decision_until"], retire: { refs: "policyRefs" } },
  { table: "agent_door_agents", columns: ["id", "name", "specialist", "sponsor", "sponsor_name", "revoked", "window", "requests", "tombstone"], match: match("sponsor=json_extract(?1,'$[0]')") },
  { table: "agent_door_calls", columns: ["agent", "key", "digest", "decision_id", "created_at", "state", "outcome", "expires_at"], match: match(`decision_id IN (${decisions})`) },
  { table: "agent_door_audit", columns: ["sequence", "id", "at", "agent", "classes", "row", "evidence"], match: match(`rowid IN (
    WITH selected(decision_id) AS MATERIALIZED (${decisions}) SELECT rowid FROM agent_door_audit
    WHERE id IN (SELECT decision_id FROM selected) OR json_extract(row,'$.decision_id') IN (SELECT decision_id FROM selected)
      OR json_extract(row,'$.replay_of') IN (SELECT decision_id FROM selected))`) },
  { table: "agent_door_approvals", columns: ["id", "state", "saved", "approvals", "result", "version"], match: match(`json_extract(saved,'$.decision_id') IN (${decisions}) OR ${approvals}`) },
  { table: "agent_door_reviews", columns: ["id", "state", "saved", "marked_by", "marked_at", "version"], match: match(`json_extract(saved,'$.decision_id') IN (${decisions}) OR ${reviews}`) },
  { table: "agent_door_events", columns: ["sequence", "id", "uri", "event"], match: match(`${mentions("agent_door_events", ["uri", "event"])} OR json_extract(event,'$.decision_id') IN (${decisions})`) },
  { table: "agent_door_usage", columns: ["decision_id", "at", "seed", "specialist", "agent", "classes"], match: match(`decision_id IN (${decisions}) OR ${mentions("agent_door_usage", ["classes"])}`) },
  { table: "agent_door_relay", columns: ["sequence", "decision_id", "business"], unrelated: "Decision IDs and installation Business ID only. The pull projection reads current audit evidence." },
  { table: "agent_door_retired_refs", columns: ["digest", "marker"], unrelated: "Value-free policy retirement survives restore." },
  { table: "agent_door_installer_grants", columns: ["id", "token_hash", "request_jti", "kid", "agent", "agent_name", "job", "scopes", "sponsor", "issued_at", "expires_at", "revoked_at", "revoked_by", "revoked_person"],
    unrelated: "Native operator erasure removes the keys the operator made in its own transaction." },
  { table: "agent_door_standing_approvals", columns: ["id", "business", "installation", "owner", "native_owner", "surface", "rule", "classes", "granted_at", "granted_by_approval", "revoked_at", "revoked_by"],
    unrelated: "Policy retirement removes a lasting yes the operator gave or took back." },
  { table: "agent_door_replay_aliases", columns: ["agent", "alias", "call_id", "tombstone"], unrelated: "Installation-private replay associations expire with their calls." },
] };

export async function agentSponsorErased(db: D1Database, id: string) {
  return !await db.prepare("SELECT 1 FROM oa_operators WHERE id=? AND status='active'").bind(id).first();
}

export async function eraseOperatorAgentArtifacts(db: D1Database, secret: string, operator: { id: string; email: string }, tombstone: Tombstone) {
  return agentErasureStatements({
    db, secret, map: operatorAgentArtifacts, tombstone,
    subject: {
      values: JSON.stringify([operator.id, operator.email]),
      policyRefs: JSON.stringify(await operatorPolicyRefs(db, operator.id)),
    },
    checkpoint: async () => [
      ...await redactionStatements(db),
      ...await invalidateTransfersStatements(db),
    ],
  });
}
