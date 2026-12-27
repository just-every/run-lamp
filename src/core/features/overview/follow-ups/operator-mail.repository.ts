import { requestBindings } from "../../../platform/bindings.server";
import type { OperatorMailResult } from "./types";

interface Recipient {
  alertId: string;
  displayName: string | null;
  mailKey: string;
  checkpoint: string | null;
  stopped: number;
}

// Positions belong to the frozen envelope, never to today's team order.
// Erasure can shorten that list. An old worker can also write a rejection
// without updating checkpoints. In either case only keyed evidence survives.
const recipientsSql = `
SELECT n.id AS alertId, o.display_name AS displayName, n.failed_at IS NOT NULL AS stopped,
  'operator-alert/' || n.id || '/' || r.value AS mailKey,
  CASE WHEN COALESCE(n.last_error,'') NOT GLOB '* rejected mail with [45][0-9][0-9].'
    AND json_array_length(n.payload_json,'$.alertProgress.outcomes')=json_array_length(n.payload_json,'$.recipients')
    THEN json_extract(n.payload_json,'$.alertProgress.outcomes[' || r.key || ']') END AS checkpoint
FROM notification_outbox n
JOIN json_each(CASE WHEN json_valid(n.payload_json) THEN n.payload_json END, '$.recipients') r
LEFT JOIN oa_operators o ON o.email=lower(r.value) AND o.status='active'
  AND o.created_at<=round(unixepoch(n.created_at,'subsec')*1000)
WHERE n.id IN (SELECT value FROM json_each(?)) AND n.completed_at IS NULL
  AND r.type='text' AND typeof(r.key)='integer'
ORDER BY n.id,r.key`;

// Match the same identities as dispatch's alertMailEvidence. A failover
// acceptance is conclusive. Conflicting direct claims leave only that
// recipient dependent on an aligned checkpoint, never on provider order.
const claimsSql = `
SELECT k.value AS messageKey,
  CASE WHEN r.state='accepted' THEN 'accepted'
    WHEN count(DISTINCT l.state)=1 THEN min(l.state) END AS state
FROM json_each(?) k
LEFT JOIN mail_provider_routes r ON r.message_key=k.value
LEFT JOIN mail_send_ledger l ON l.id IN ('postmark-'||k.value,'mailgun-'||k.value,
  'ses-'||k.value,'sendgrid-'||k.value,'rer-'||k.value)
GROUP BY k.value, r.state`;

async function messageKey({ mailKey }: Recipient) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(mailKey));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function status({ checkpoint, stopped }: Recipient, claim: string | null): OperatorMailResult["status"] {
  if (claim === "accepted" || checkpoint === "accepted") return "accepted";
  if (claim === "rejected") return "rejected";
  if (claim === "sending" || claim === "uncertain") return "uncertain";
  switch (checkpoint) {
    case "retry": return stopped ? "stopped" : "retry";
    case "pending": return stopped ? "unknown" : "pending";
    case "uncertain": case "failed": case "suppressed": return checkpoint;
    default: return "unknown";
  }
}

export async function readOperatorMail(alertIds: string[]) {
  const results = new Map<string, OperatorMailResult[]>();
  if (!alertIds.length) return results;
  const db = requestBindings().DB;
  const { results: recipients } = await db.prepare(recipientsSql).bind(JSON.stringify(alertIds)).all<Recipient>();
  if (!recipients.length) return results;
  const keys = await Promise.all(recipients.map(messageKey));
  const { results: claims } = await db.prepare(claimsSql).bind(JSON.stringify(keys))
    .all<{ messageKey: string; state: string | null }>();
  const byKey = new Map(claims.map(row => [row.messageKey, row.state]));
  for (const [index, recipient] of recipients.entries()) {
    const { alertId, displayName } = recipient;
    const group = results.get(alertId) ?? [];
    group.push({
      displayName: displayName?.trim() && !/@|:\/\//.test(displayName) ? displayName : null,
      status: status(recipient, byKey.get(keys[index]) ?? null),
    });
    results.set(alertId, group);
  }
  return results;
}
