// Base authenticates the signed envelope after reading its JSON wrapper.
const maxPolicyBytes = 256 * 1024;

export async function boundedPolicyRequest(request: Request): Promise<Request | null> {
  if (Number(request.headers.get('content-length')) > maxPolicyBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return request;
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxPolicyBytes) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return new Request(request, { body: bytes });
}
