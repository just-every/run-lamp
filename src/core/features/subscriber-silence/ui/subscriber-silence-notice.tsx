import { useAppData } from "../../../app/client/ui/api";
import type { SubscriberSilence } from "../repository";

/** On every screen that posts: what is written here reaches the page, and nobody's inbox. */
export function SubscriberSilenceNotice() {
  const { data } = useAppData<SubscriberSilence>("/api/app/subscriber-silence");
  if (!data?.silent) return null;
  return <section className="update-due-notice" aria-label="Nothing is sent to subscribers">
    <div className="update-due-row"><span><strong>Lamp sends nothing to subscribers</strong><small>What you post appears on the page only. An owner or admin can change this in <a href="/app/settings#notifications">Settings → Notifications</a>. Nothing you post now is sent later.</small></span></div>
  </section>;
}
