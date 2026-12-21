import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { uploadMoveIn } from "../src/core/features/statuspage-import/move-in-client.ts";
import { preferencePageId } from "../src/core/features/statuspage-import/sorry/component-parity.ts";
import { readSorryResponses } from "../src/core/features/statuspage-import/sorry/read.ts";
import { privateUploadName } from "../src/core/features/statuspage-import/sorry/private-upload.ts";
import { sorryLimits } from "../src/core/features/statuspage-import/sorry/schema.ts";

function privateOwner(stat) {
  return !(stat.mode & 0o077) && (!process.getuid || stat.uid === process.getuid());
}

async function savedFiles(directory) {
  const root = await lstat(directory);
  if (!root.isDirectory() || !privateOwner(root)) throw new Error();
  const names = await readdir(directory);
  if (names.length > sorryLimits.files) throw new Error();
  const files = [];
  let left = sorryLimits.maxBytes;
  for (const name of names.sort()) {
    if (!/^sorry-[a-z0-9-]+\.json$/.test(name)) throw new Error();
    const handle = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !privateOwner(stat) || stat.nlink !== 1 || stat.size > left) throw new Error();
      const bytes = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await handle.read(bytes);
      if (bytesRead !== stat.size) throw new Error();
      left -= bytesRead;
      files.push({ name, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, bytesRead)) });
    } finally { await handle.close(); }
  }
  return files;
}

// Run inside the trusted file client. The transport supplies a fresh
// action=uploads grant per request. Neither files nor grants cross MCP.
export async function uploadSorryPreferences({ directory, pageId, publicAccessAcknowledged, clientId }, post) {
  try {
    const name = privateUploadName(clientId);
    preferencePageId.parse(pageId);
    if (publicAccessAcknowledged !== true) throw new Error();
    const files = await savedFiles(directory);
    const input = { source: "sorry", subscriberMode: "inactive", publicAccessAcknowledged, pageId, files };
    const read = await readSorryResponses(files, input);
    if (read.data.inactiveSorryPage !== pageId || !read.records.some(row => row.kind === "subscriber") ||
        read.artifacts.some(file => file.original?.status !== "available") ||
        Buffer.byteLength(JSON.stringify(input)) > 2 * sorryLimits.maxBytes) throw new Error();
    const upload_id = await uploadMoveIn("sorry", input, async chunk => {
      const response = await post("/api/rer/import/uploads", { ...chunk, name });
      if (!response.ok) throw new Error();
      const result = await response.json();
      const uploadId = z.uuid().parse(result.uploadId);
      if ((chunk.uploadId && uploadId !== chunk.uploadId) || result.bundleSha256 !== chunk.bundleSha256 ||
          result.complete !== (chunk.index + 1 === chunk.totalChunks)) throw new Error();
      return { uploadId };
    });
    return { upload_id };
  } catch {
    // Neither the reader's diagnostics nor transport errors are safe to echo.
    throw new Error("Private Sorry upload failed. Check the saved export and upload authority.");
  }
}
