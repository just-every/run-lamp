import { sha256 } from "../../../../modules/import-kit/src/provenance/identity.ts";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A canonical ULID whose time part is the source record's own time and whose
 * random part is derived from its source identity, so a re-plan names the
 * same native records. */
export function stableId(key: string, at: string, namespace = "statuspage") {
  let time = Math.max(0, Date.parse(at) || 0), prefix = "";
  for (let index = 0; index < 10; index += 1) { prefix = CROCKFORD[time % 32] + prefix; time = Math.floor(time / 32); }
  const digest = sha256(`${namespace}:${key}`);
  let suffix = "";
  for (let index = 0; index < 16; index += 1) suffix += CROCKFORD[parseInt(digest.slice(index * 2, index * 2 + 2), 16) % 32];
  return prefix + suffix;
}
