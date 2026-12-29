import { useAppData } from "../../../app/client/ui/api";
import type { SubscriberSilence } from "../repository";

/** The posting screen and its notification choices share the same read. */
export function useSubscriberSilence() {
  const { data, error, loading, refresh } = useAppData<SubscriberSilence>("/api/app/subscriber-silence");
  // useAppData keeps the previous response during a refresh and after a failure.
  const silent = !loading && error === null && typeof data?.silent === "boolean" ? data.silent : undefined;
  const banner = silent ? <section className="update-due-notice" aria-label="Subscriber notification status">
    <div className="update-due-row"><span><strong>Subscriber notifications were paused at last check</strong><small>During a pause, updates appear on the page and Lamp sends nothing to subscribers. An owner or admin can resume sending in <a href="/app/settings#notifications">Settings → Notifications</a>. Messages held during the pause won’t be sent later.</small></span></div>
  </section> : null;
  return { silent, loading, refresh, banner };
}

export function SubscriberSilenceNotice() {
  return useSubscriberSilence().banner;
}
