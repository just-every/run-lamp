import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { compareSorryComponents, preferencePageId } from "../src/core/features/statuspage-import/sorry/component-parity.ts";
import { readSorryComponentSnapshot } from "../src/core/features/statuspage-import/sorry/read.ts";
import { sorryLimits } from "../src/core/features/statuspage-import/sorry/schema.ts";

const help = `node --experimental-strip-types scripts/sorry-compare.mjs PUBLIC_DIR MANAGEMENT_DIR

Compare saved Sorry page IDs and complete component and group records locally.
Reads only sorry-status.json, sorry-page.json and the sorry-components pages.
No subscriber files are opened. Nothing is uploaded or written.
Exit 0 for matching records, 1 for differences, 2 for invalid inputs.
This cannot check the installed import or authorize a subscriber review.`;

async function snapshot(directory, isPublic) {
  if (!(await lstat(directory)).isDirectory()) throw new Error();
  const files = [];
  let bytes = 0;
  for (const name of await readdir(directory)) {
    if (name !== "sorry-status.json" && name !== "sorry-page.json" && name !== "sorry-components.json") {
      if (!name.startsWith("sorry-components-") || !name.endsWith(".json")) continue;
      if (!/^sorry-components-[1-9][0-9]*\.json$/u.test(name)) throw new Error();
    }
    if (files.length >= sorryLimits.pages + 1) throw new Error();
    const handle = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      bytes += stat.size;
      if (!stat.isFile() || bytes > sorryLimits.maxBytes) throw new Error();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await handle.readFile());
      files.push({ name, text });
    } finally { await handle.close(); }
  }
  const saved = await readSorryComponentSnapshot(files);
  if (saved.isPublic !== isPublic) throw new Error();
  return saved;
}

function report(status, code, result = {}) {
  console.log(JSON.stringify({ code, ...result }));
  process.exitCode = status;
}

async function main(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) return console.log(help);
  if (args.length !== 2) return report(2, "usage");
  // Parser and filesystem errors can contain values, filenames and field
  // paths. Only these fixed codes and aggregate counts leave the process.
  const [published, management] = await Promise.allSettled([snapshot(args[0], true), snapshot(args[1], false)]);
  if (published.status === "rejected") return report(2, "invalid_public_capture");
  if (management.status === "rejected") return report(2, "invalid_management_capture");
  if (!preferencePageId.safeParse(published.value.pageId).success || !preferencePageId.safeParse(management.value.pageId).success) {
    return report(2, "explicit_page_id_required");
  }
  if (published.value.pageId !== management.value.pageId) return report(1, "page_mismatch");
  const result = compareSorryComponents(published.value.records, management.value.records);
  return result.matches ? report(0, "match", result) : report(1, "component_mismatch", result);
}

await main(process.argv.slice(2)).catch(() => report(2, "invalid_capture"));
