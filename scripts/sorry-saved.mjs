import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { preferencePageId } from "../src/core/features/statuspage-import/sorry/component-parity.ts";
import { checkSorryResponses } from "../src/core/features/statuspage-import/sorry/fetch.ts";
import { parseSorryJson, sorrySubscriberChannels } from "../src/core/features/statuspage-import/sorry/json.ts";
import { readSorryResponses } from "../src/core/features/statuspage-import/sorry/read.ts";
import { sorryLimits } from "../src/core/features/statuspage-import/sorry/schema.ts";
import { exclusions } from "../src/core/features/statuspage-import/sorry/subscribers.ts";
import { validImportEmail } from "../src/core/features/subscribers/destination.ts";

const numbered = (stem, page) => `sorry-${stem}${page === 1 ? "" : `-${page}`}.json`;

/** The files of a private directory, unread by anybody else. */
export async function savedFiles(directory) {
  const root = await lstat(directory).catch(() => undefined);
  if (!root?.isDirectory() || root.mode & 0o077 || process.getuid && root.uid !== process.getuid()) {
    throw new Error("The saved answers need an existing directory that only you can open (chmod 700).");
  }
  const names = await readdir(directory);
  if (names.length > sorryLimits.files) throw new Error("The directory holds more than 200 files.");
  const files = new Map();
  let left = sorryLimits.maxBytes;
  for (const name of names) {
    const handle = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || (left -= stat.size) < 0) throw new Error(`${name} is not a regular file, or the directory exceeds 8 MiB.`);
      files.set(name, await handle.readFile());
    } finally { await handle.close(); }
  }
  return files;
}

/** Every read this page needs, as far as the saved answers show it. */
function reads(files, pageId, perPage) {
  const base = `/v1/pages/${pageId}`, list = [];
  function read(file, path, query = {}) {
    list.push({ file, path: base + path, query });
    if (!files.has(file)) return undefined;
    try {
      const value = parseSorryJson(new TextDecoder("utf-8", { fatal: true }).decode(files.get(file)));
      if (value.response && typeof value.response === "object") return value;
    } catch { /* Named below, without its content. */ }
    throw new Error(`${file} does not hold Sorry's answer to this read. Delete it and read it again.`);
  }
  function collection(stem, query = {}, size) {
    const rows = [];
    let pages = 1;
    for (let page = 1; page <= Math.min(pages, sorryLimits.pages); page++) {
      const value = read(numbered(stem.replaceAll("_", "-"), page), `/${stem}`, { ...query, ...(size || page > 1 ? { page: String(page) } : {}), ...(size ? { per_page: String(size) } : {}) });
      if (!Array.isArray(value?.response)) continue;
      rows.push(...value.response);
      if (value.pagination) pages = Number(value.pagination.pages);
      else if (value.response.length === size) pages = page + 1;
    }
    return rows;
  }
  read("sorry-page.json", "");
  collection("components");
  const notices = collection("notices", { include: "components,updates" });
  collection("subscribers", { include: "components" }, perPage);
  collection("notice_templates", {}, 25);
  collection("update_templates", {}, 25);
  for (const { id } of notices) read(`sorry-notice-${id}.json`, `/notices/${id}`, { include: "components,updates" });
  return list;
}

const tally = names => names.reduce((counts, name) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }), {});

/** What the copy holds, by Lamp's own reader. Counts only: no address leaves the files. */
async function contents(files, pageId) {
  const { accounting, data } = await readSorryResponses(files, { subscriberMode: "inactive", pageId, publicAccessAcknowledged: true });
  const people = accounting.filter(row => row.kind === "subscriber");
  const excluded = people.filter(row => row.exclusion).map(row => row.exclusion);
  // Subscriber-only review resolves consent, duplicates and component choices
  // in the private reader, then checks the remaining addresses in mapSubscriber.
  let all = 0, selected = 0;
  for (const subscriber of data.subscribers) {
    if (!validImportEmail(subscriber.email)) excluded.push("invalid");
    else if (subscriber.components.length) selected++;
    else all++;
  }
  const outcomes = { suppressed: 0, unresolved: 0, duplicate: 0, unsupported: 0 };
  for (const code of excluded) outcomes[exclusions[code][0]]++;
  return {
    subscribers: people.length, emailSubscribers: all + selected, all, selected, ...outcomes,
    notCarried: tally(excluded), channels: tally(people.flatMap(row => row.channels)),
    components: data.components.length, groups: data.groups.length, notices: data.incidents.length + data.maintenance.length, templates: data.sorryTemplates.length,
  };
}

/** A copy without phone numbers and chat addresses. Who follows by them stays
 * countable. Lamp's reader has to find none left, or there is no copy. */
export async function emailOnly(files, pageId) {
  const channel = new RegExp(`("(?:${Object.keys(sorrySubscriberChannels).join("|")})"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, "gu");
  const copy = files.map(({ name, text }) => ({ name, text: name.startsWith("sorry-subscribers") ? text.replace(channel, "$1null") : text }));
  const { artifacts } = await readSorryResponses(copy, { subscriberMode: "inactive", pageId, publicAccessAcknowledged: true });
  if (artifacts.some(file => file.original?.status !== "available")) throw new Error("A phone number or chat address could not be left out, so no copy was made.");
  return copy;
}

/** Lists the reads still missing, or checks the finished copy as a direct capture is checked. */
export async function checkSaved(directory, pageId, perPage) {
  const saved = await savedFiles(directory), all = reads(saved, pageId, perPage);
  const missing = all.filter(({ file }) => !saved.has(file));
  if (missing.length) return { complete: false, saved: all.length - missing.length, reads: missing };
  const known = new Map(all.map(({ file, path, query }) => [`${path}?${new URLSearchParams(Object.entries(query).sort())}`, file]));
  const extra = [...saved.keys()].find(name => !all.some(({ file }) => file === name));
  if (extra) throw new Error(`${extra} belongs to no read of this page. Remove it.`);
  // A list that changed between two reads cannot be patched with a single new answer.
  const files = await checkSorryResponses({ pageId, subscribersPerPage: perPage, async answer(url) {
    return new Response(saved.get(known.get(`${url.pathname}?${new URLSearchParams([...url.searchParams].sort())}`)));
  } }).catch(error => { throw new Error(`${error.message.replace("; nothing was retained.", ".")} Keep these answers: the check changed nothing. If Sorry's list changed between two reads, read the page again into a new directory.`); });
  try { return { complete: true, saved: files.length, contents: await contents(files, pageId), files }; }
  catch (error) { return { complete: true, saved: files.length, loads: false, reason: error.message, files }; }
}

/** The ordinary capture diagnostics can contain paths, source IDs and field
 * values. Return only counts, even when a continuation page is missing. */
export async function countSaved(directory, pageId, perPage) {
  preferencePageId.parse(pageId);
  const result = await checkSaved(directory, pageId, perPage);
  if (!result.complete) return {
    complete: false, missingReads: result.reads.length,
    missingSubscriberPages: result.reads.filter(read => read.file.startsWith("sorry-subscribers")).length,
  };
  if (!result.contents) throw new Error("Invalid Sorry export.");
  return { complete: true, basis: "source", lampPreferences: "unknown", contents: result.contents };
}
