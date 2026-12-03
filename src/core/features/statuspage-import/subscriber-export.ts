import { sha256 } from "../../../../modules/import-kit/src/d1/index.ts";
import { readFileSource } from "../../../../modules/import-kit/src/readers/index.ts";
import { csvRows } from "../../shared/csv-rows";
import { normalizeEmail } from "../subscribers/destination";
import type { ReaderLimits } from "../../../../modules/import-kit/src/types.ts";
import { sourceSchemas, type SavedFile, type SubscriberCohort } from "./source";
import { smsNumber } from "./statuspage-subscribers";

const fields = ["confirmed at", "email", "endpoint", "phone country", "phone number", "state"];
const states = new Map<string, SubscriberCohort>([
  ["active", "active"], ["unconfirmed", "unconfirmed"], ["pending", "unconfirmed"],
  ["quarantined", "quarantined"], ["unsubscribed", "unsubscribed"], ["deleted", "unsubscribed"],
  ["inactive", "inactive"], ["suspended", "suspended"],
]);

export const isSubscriberExport = ({ name }: SavedFile) => /\.csv$/iu.test(name);

function subscriberExportRows(file: SavedFile, pageId: string, components: ReadonlySet<string>, maxRows: number) {
  const rows = csvRows(file.text);
  const headers = rows.shift()?.map(header => header.trim()) ?? [];
  const positions = new Map(headers.map((header, index) => [header.toLowerCase(), index]));
  if (positions.size !== headers.length || !fields.every(field => positions.has(field))) {
    throw new Error("Expected the CSV from Statuspage’s Export subscribers action.");
  }
  const choices = headers.flatMap((header, index) => {
    if (fields.includes(header.toLowerCase())) return [];
    const component = / \(([A-Za-z0-9_-]{1,64})\)$/u.exec(header)?.[1];
    if (!component || !components.has(component)) throw new Error("A subscriber CSV column does not match a component on the selected Statuspage page.");
    return [{ component, index }];
  });
  if (new Set(choices.map(choice => choice.component)).size !== choices.length) throw new Error("The subscriber CSV repeats a component column.");
  if (rows.length > maxRows) throw new Error(`The subscriber CSV exceeds the ${maxRows}-row limit.`);

  return rows.flatMap((cells, index) => {
    if (cells.every(cell => !cell.trim())) return [];
    const invalid = (reason: string): never => { throw new Error(`Subscriber CSV row ${index + 2}: ${reason}.`); };
    if (cells.length !== headers.length) invalid("the number of cells does not match the header");
    const value = (field: string) => cells[positions.get(field)!].trim();
    const state = states.get(value("state").toLowerCase()) ?? invalid("the source subscription state is missing or unrecognized");
    const email = normalizeEmail(value("email")), endpoint = value("endpoint");
    const phone_number = value("phone number"), phone_country = value("phone country").toUpperCase();
    if (phone_number && (endpoint || email)) invalid("the subscription channel is ambiguous");
    const mode = endpoint ? "webhook" : phone_number ? "sms" : "email";
    const selected = choices.flatMap(({ component, index }) => {
      const mark = cells[index].trim().toLowerCase();
      if (mark === "x") return [component];
      if (mark) invalid("a component choice is neither X nor blank");
      return [];
    });
    if (!endpoint && !phone_number && !email) invalid("the subscription destination is missing");
    const destination = mode === "sms" ? smsNumber({ phone_number, phone_country }) || `${phone_country}:${phone_number}` : endpoint || email;
    return [{
      id: sha256(JSON.stringify([pageId, mode, destination])), mode, email, endpoint, phone_number, phone_country,
      confirmed_at: value("confirmed at"), sourceCohort: state,
      // A blank row in a component matrix does not establish whole-page consent.
      ...(choices.length ? { component_matrix: true } : {}),
      components: selected.sort(),
    }];
  });
}

export async function readSubscriberExport(file: SavedFile, namespace: string, pageId: string, components: ReadonlySet<string>, limits: ReaderLimits & { maxSubscriberRecords: number }) {
  const rows = subscriberExportRows(file, pageId, components, limits.maxSubscriberRecords);
  const bytes = new TextEncoder().encode(file.text);
  // Reuse the source reader's record and credential checks, but identify the
  // original CSV bytes in the archive and every record's provenance.
  const parsed = await readFileSource({
    namespace, name: file.name, format: "json", bytes: new TextEncoder().encode(JSON.stringify(rows)),
    parse(raw) { const subscriber = sourceSchemas.subscriber.parse(raw); return { kind: "subscriber", sourceId: subscriber.id, payload: raw }; },
  }, { ...limits, maxBytes: limits.maxBytes === undefined ? undefined : limits.maxBytes * 3 });
  const artifact = { name: file.name, size: bytes.length, sha256: sha256(bytes) };
  for (const record of parsed.records) record.artifactHash = artifact.sha256;
  return { artifact, records: parsed.records };
}
