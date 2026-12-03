import { appApi } from "../../../app/client/ui/api";
import { createMoveInClient } from "../move-in-client";

export function moveInDoor(source: string) {
  return createMoveInClient(source, (action, body) => appApi(`/api/operator/import/${action}`, {
    method: "POST", headers: { "X-Import-Source": source }, body: JSON.stringify(body),
  }));
}
