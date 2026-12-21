import { sha256 } from "../../../../../modules/import-kit/src/provenance/identity.ts";

// The owner-authorized uploader names the intended MCP client. The upload
// reference alone never lets a different client inspect a private file.
export function privateUploadName(clientId: string) {
  if (!clientId?.trim()) throw new Error("Missing review client");
  return `sorry-inactive-${sha256(clientId)}.json`;
}
