export default function initializeOwner({ request, origin, claim, displayName }) {
  return request(new URL(claim.path, origin).href, {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' },
    body: JSON.stringify({ token: claim.token, displayName, returnTo: '/app' }),
  });
}
