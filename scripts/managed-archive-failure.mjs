const errorEnvelopeBytes = 8 * 1024;
const errorEnvelopeReadMs = 2_000;
const requestIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const authorityUnavailable = "managed_cloudflare_unavailable";
const providerConflict = "managed_cloudflare_r2_provider_conflict";
const platformCodes = new Set([
  authorityUnavailable,
  providerConflict,
  "business_grant_unavailable",
  "managed_cloudflare_credential_expired",
  "managed_cloudflare_scope",
  "managed_cloudflare_r2_metadata_unavailable",
  "managed_cloudflare_r2_representation_unconfirmed",
  "managed_cloudflare_response_invalid",
]);
const authorityReasons = new Set([
  "configuration_unavailable",
  "binding_changed",
  "managed_host_unavailable",
  "verification_unusable",
  "verification_refused",
  "verification_unconfirmed",
  "parent_unavailable",
]);

async function readErrorEnvelope(response) {
  const type = response.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase();
  const length = Number(response.headers["content-length"]);
  if (type !== "application/json" || length > errorEnvelopeBytes) {
    response.destroy();
    return;
  }

  // A chunked or stalled response must also stay within the read limits.
  const timer = setTimeout(() => response.destroy(), errorEnvelopeReadMs);
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > errorEnvelopeBytes) return;
      chunks.push(chunk);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch {
    // Keep the known status when the envelope is unreadable.
  } finally {
    clearTimeout(timer);
  }
}

export async function managedObjectFailure(response) {
  const envelope = await readErrorEnvelope(response);
  const code = platformCodes.has(envelope?.code) ? envelope.code : undefined;
  const platformReason = code === authorityUnavailable && authorityReasons.has(envelope.reason) ? envelope.reason : undefined;
  const requestId = response.headers["x-request-id"];
  const diagnostics = {
    ...(code ? { code } : {}),
    ...(platformReason ? { platformReason } : {}),
    ...(requestId?.length === 36 && requestIdPattern.test(requestId) ? { requestId } : {}),
  };

  // Older Platform releases used the provider-compatible numeric error
  // envelope for object conflicts. Their authority failures already had a
  // top-level string code. An ambiguous 409 cannot trigger a refresh.
  const legacyConflict = envelope?.success === false && !Object.hasOwn(envelope, "code") &&
    Array.isArray(envelope.errors) && envelope.errors[0]?.code === 409;
  const retry = code !== authorityUnavailable && (response.statusCode === 404 ||
    (response.statusCode === 409 && (code === providerConflict || legacyConflict)));
  return { diagnostics, retry };
}
