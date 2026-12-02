import { z } from "zod";
import { canonicalJson, sha256 } from "../../../../modules/import-kit/src/provenance/identity";
import type { Json } from "../../../../modules/import-kit/src/types";
import type { Accounting } from "./rows";
import { subscriberCsvRecords } from "../subscribers/csv";
import { normalizeEmail } from "../subscribers/destination";
import type { ReadSource, SavedFile } from "./source";

const emailAddress = z.email().max(320);
const subscribedStates = new Set(["active", "subscribed", "confirmed"]);

/** A page-wide subscriber list from the previous tool. Extra columns might carry
 * component choices or other consent restrictions, so they require a different reader. */
export function readSubscriberList(files: SavedFile[]): ReadSource {
  if (files.length !== 1 || !/\.csv$/iu.test(files[0].name)) throw new Error("Choose one subscriber CSV file.");
  const file = files[0];
  const [columns, ...rows] = subscriberCsvRecords(file.text);
  const headers = columns?.map(cell => cell.trim().toLowerCase()) ?? [];
  const emailColumn = headers.indexOf("email"), stateColumn = headers.indexOf("state");
  if (emailColumn < 0 || new Set(headers).size !== headers.length || headers.some(name => name !== "email" && name !== "state")) {
    throw new Error("Use an email column and an optional state column for page-wide subscribers. Use a provider export for component choices.");
  }
  if (!rows.length) throw new Error("Choose a CSV containing subscriber rows.");
  const inactive = new Set<string>();
  const subscribers = rows.map((cells, index) => {
    if (cells.length !== headers.length) throw new Error(`Subscriber CSV row ${index + 2} has a different number of cells than the header.`);
    const email = normalizeEmail(cells[emailColumn]);
    const subscribed = stateColumn < 0 || subscribedStates.has(cells[stateColumn].trim().toLowerCase());
    if (!subscribed) inactive.add(email);
    return { email, subscribed };
  });

  const artifact = { name: file.name, sha256: sha256(file.text), size: new TextEncoder().encode(file.text).byteLength };
  const accounting: Accounting[] = [];
  const read: ReadSource = { namespace: "csv", records: [], artifacts: [artifact], origins: new Map(), accounting,
    data: { groups: [], components: [], incidents: [], maintenance: [], subscribers: [] } };
  const occurrences = new Map<string, number>();
  for (const [index, { email, subscribed }] of subscribers.entries()) {
    const occurrence = (occurrences.get(email) ?? 0) + 1;
    occurrences.set(email, occurrence);
    // Stable across file renames and row reordering. The report's source ID never contains an address.
    const identity = sha256(email);
    const sourceId = occurrence === 1 ? identity : `${identity}-${occurrence}`;
    const valid = emailAddress.safeParse(email).success;
    const payload: Json = valid ? { email, subscribed } : { subscribed };
    read.records.push({ namespace: "csv", kind: "subscriber", sourceId, payload, payloadHash: sha256(canonicalJson(payload)),
      artifactHash: artifact.sha256, location: { artifact: artifact.name, row: index + 2 } });
    read.origins.set(`subscriber:${sourceId}`, artifact);

    let reason: string | undefined;
    if (!valid) reason = "The email address is invalid.";
    else if (!subscribed) reason = "This row does not show a subscribed address.";
    else if (inactive.has(email)) reason = "Another row for this address does not show a subscription.";
    else if (occurrence > 1) reason = "This address occurs earlier in the file.";
    if (reason) {
      accounting.push({ kind: "subscriber", sourceId, name: `CSV row ${index + 2}`, outcome: "skipped", reason, channels: ["Email"] });
    } else {
      read.data.subscribers.push({ id: sourceId, mode: "email", email });
    }
  }
  return read;
}
