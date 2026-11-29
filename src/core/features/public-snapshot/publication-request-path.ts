export function isPublicationWrite(method: string, path: string) {
  if (path === "/api/app/page-settings") return method === "PUT";
  if (path === "/api/app/page-settings/logo") return method === "POST" || method === "DELETE";
  return method === "POST" && (path === "/api/app/components" || /^\/api\/app\/incidents\/[^/]+\/publish$/.test(path));
}

export const publicSnapshotObject = "public-snapshot-reads";
export const publicSubscribeObject = "public-subscribe";
export const publicAssetTrafficObject = "public-asset-traffic";

export function isPublicSnapshotRead(method: string, path: string) {
  return (method === "GET" || method === "HEAD") && (
    path === "/assets/logo" || path === "/history" || path.startsWith("/history/") ||
    /^\/incidents\/[^/]+(?:\/publication)?$/.test(path)
  );
}
