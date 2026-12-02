import assert from 'node:assert/strict';
import { createHash, randomUUID, sign } from 'node:crypto';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

export function businessDoor(runtime, { issuer, kid, installationId, operator, privateKey }) {
  return async function request(action, body, approval = {}, expectedStatus = 200) {
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      v: 1, iss: issuer, aud: runtime.appOrigin, installationId, email: operator.email, jti: randomUUID(),
      iat: now, exp: now + 300, action, namespace: 'instatus', maxBytes: 8 * 1024 * 1024, maxChunks: 128, maxRecords: 5000, ...approval,
    };
    const input = encode({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid }) + '.' + encode(claims);
    const signature = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    const response = await runtime.raw('/api/rer/import/' + action, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + input + '.' + signature, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expectedStatus, action + ': ' + JSON.stringify(result));
    return result;
  };
}

export async function upload(door, file) {
  const bytes = Buffer.from(JSON.stringify(file));
  const bundleSha256 = hash(bytes);
  const chunkSize = 65536;
  const totalChunks = Math.ceil(bytes.length / chunkSize);
  let uploadId;
  for (let index = 0; index < totalChunks; index++) {
    const chunk = bytes.subarray(index * chunkSize, (index + 1) * chunkSize);
    ({ uploadId } = await door('uploads', {
      ...(uploadId ? { uploadId } : {}), name: 'bracken-instatus.json', bundleSha256, totalBytes: bytes.length,
      totalChunks, index, chunkSha256: hash(chunk), base64: chunk.toString('base64'),
    }));
  }
  return uploadId;
}
