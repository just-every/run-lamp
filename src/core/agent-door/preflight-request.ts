import { headerName } from "../../../modules/agent-door/wire";
import { preflightName } from "./sorry-preferences";

export const maxBodyBytes = 1024 * 1024;

// Base requires an object and drops undeclared properties before classification.
// Normalize only this no-input call. Leave transport errors and authorization
// to Base, which starts reading the stream only after authentication.
function normalize(bytes: Uint8Array) {
  let rpc;
  try {
    rpc = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return bytes;
  }
  const params = rpc?.params;
  if (rpc?.method !== "tools/call") return bytes;
  if (params?.name !== preflightName && !Array.isArray(params?.name)) return bytes;
  const args = params.arguments;
  // The legacy transport coerces array names to strings during dispatch.
  if (Array.isArray(params.name)) params.name = null;
  else if (args === undefined) params.arguments = {};
  else if (args && typeof args === "object" && !Array.isArray(args) && Object.keys(args).length) params.arguments = null;
  else return bytes;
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
      (name && name !== preflightName) || Number(request.headers.get("content-length")) > maxBodyBytes) return request;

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
