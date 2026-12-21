import { z } from "zod";
import { headerName } from "../../../modules/agent-door/wire";
import { preflightName, reviewInput, reviewName, stageName, stageRequest, reconcileName, reconcileRequest } from "./sorry-preferences";

export const maxBodyBytes = 1024 * 1024;

// Base requires an object and drops undeclared properties before classification.
// Refuse extra fields and non-opaque review keys before audit. Base still
// handles transport errors and authenticates before reading the stream.
const calls = new Map<string, z.ZodType>([
  [reviewName, reviewInput.extend({ idempotency_key: z.uuid() })],
  [stageName, stageRequest.extend({ idempotency_key: z.string().min(1).max(200) })],
  [reconcileName, reconcileRequest],
]);
function normalize(bytes: Uint8Array) {
  let rpc;
  try {
    rpc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return bytes;
  }
  const params = rpc?.params;
  if (rpc?.method !== "tools/call") return bytes;
  if (params?.name !== preflightName && !calls.has(params?.name) && !Array.isArray(params?.name)) return bytes;
  const args = params.arguments;
  const schema = calls.get(params.name);
  // The legacy transport coerces array names to strings during dispatch.
  if (Array.isArray(params.name)) params.name = null;
  else if (schema) {
    if (!schema.safeParse(args).success) params.arguments = null;
  } else if (args === undefined) params.arguments = {};
  else if (args && typeof args === "object" && !Array.isArray(args) && Object.keys(args).length) params.arguments = null;
  // Never copy caller-supplied free text into the private intake audit.
  if (params._meta && typeof params._meta === "object") delete params._meta.traceparent;
  try {
    return new TextEncoder().encode(JSON.stringify(rpc));
  } catch {
    // An envelope too deeply nested to encode is not a valid tool call.
    return new Uint8Array();
  }
}

export function preflightRequest(request: Request) {
  const method = request.headers.get("mcp-method");
  const name = headerName(request.headers.get("mcp-name"));
  const source = request.body;
  if (!source || request.method !== "POST" || (method && method !== "tools/call") ||
      (name && name !== preflightName && !calls.has(name)) || Number(request.headers.get("content-length")) > maxBodyBytes) return request;

  // No tee or unconsumed clone. Forward overflow to the door's own 413 path.
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const reader = source.getReader();
      const parts: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (length + value.byteLength > maxBodyBytes) {
            await reader.cancel();
            for (const part of parts) controller.enqueue(part);
            controller.enqueue(value.subarray(0, maxBodyBytes + 1 - length));
            controller.close();
            return;
          }
          parts.push(value);
          length += value.byteLength;
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const part of parts) { bytes.set(part, offset); offset += part.length; }
        controller.enqueue(normalize(bytes));
        controller.close();
      } finally {
        reader.releaseLock();
      }
    },
  }, { highWaterMark: 0 });
  return new Request(request, { body });
}
