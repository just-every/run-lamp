import { useAppData } from "../../../app/client/ui/api";
import type { SubscriberSilence } from "../repository";

/** The posting screen and its notification choices share the same read. */
export function useSubscriberSilence() {
  const { data, error } = useAppData<SubscriberSilence>("/api/app/subscriber-silence");
  const banner = data?.silent ? <section className="update-due-notice" aria-label="Nothing is sent to subscribers">
    <div className="update-due-row"><span><strong>Lamp sends nothing to subscribers</strong><small>What you post appears on the page only. An owner or admin can change this in <a href="/app/settings#notifications">Settings → Notifications</a>. Nothing you post now is sent later.</small></span></div>
  </section> : null;
  return { silent: data?.silent, error, banner };
}

export function SubscriberSilenceNotice() {
  return useSubscriberSilence().banner;
}
