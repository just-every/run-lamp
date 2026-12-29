import { useEffect, useId } from "react";
import { FormError } from "../../../app/client/ui/states";
import { TimezoneHint, fromPageDateTime, toPageDateTime } from "../../../app/client/ui/timezone";
import { useSubscriberSilence } from "../../subscriber-silence/ui/subscriber-silence-notice";

export type Channel = "email" | "webhook" | "chat" | "sms" | "social";
/** When the update publishes: now, later (UPDATE-006, private until then) or at a past time (INCIDENT-009, notifies no one). */
export type PublishTiming = { mode: "now" | "schedule" | "backdate"; at: string | null };

const CHANNELS: Array<{ value: Channel; label: string; short: string }> = [
  { value: "email", label: "Email", short: "email" },
  { value: "sms", label: "SMS", short: "SMS" },
  { value: "webhook", label: "Webhook", short: "webhooks" },
  { value: "chat", label: "Slack and Teams", short: "Slack and Teams" },
  { value: "social", label: "Social accounts", short: "social" },
];
const ordered = (channels: Channel[]) => CHANNELS.filter(channel => channels.includes(channel.value));
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A publication time as the page's zone reads it: the time alone today, with the day otherwise. */
export function publishTime(iso: string, timezone: string) {
  const day = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short" }).format(value);
  const at = new Date(iso);
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(day(at) === day(new Date()) ? {} : { month: "short", day: "numeric" }) }).format(at);
}

/** NOTIFY-007 selects page channels. SUB-022 followers can use their own channels on later
 * public updates, even with every box clear. The eligible set is decided at publication. */
export function usePublishAudience({ channels, timing, timezone, publicSelected, firstPublication }: {
  channels: Channel[]; timing: PublishTiming; timezone: string; publicSelected: boolean; firstPublication: boolean;
}) {
  const { silent, loading, banner, refresh } = useSubscriberSilence();
  // Another operator can change the shared setting without changing this draft.
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => { window.removeEventListener("focus", onReturn); document.removeEventListener("visibilitychange", onReturn); };
  }, [refresh]);
  const when = timing.mode === "schedule" ? timing.at ? `Schedules for ${publishTime(timing.at, timezone)}` : "Choose when it publishes" : null;
  const hint = (...parts: (string | null)[]) => [when, ...parts].filter(Boolean).join("\n");
  if (timing.mode === "backdate") return { banner, refresh, summary: "Historical update", hint: "Historical: notifies no one", note: "Historical updates send no notifications." };
  if (!publicSelected) return { banner, refresh, hint: hint("No subscriber notifications") };
  if (silent) {
    const audiences = firstPublication ? "page subscribers and connected accounts" : "page subscribers, incident followers and connected accounts";
    return {
      banner, refresh, summary: "Paused at last check",
      hint: hint("Subscriber notifications were paused at last check", firstPublication ? "Sending can resume before publication" : "If sending resumes, incident followers may still be notified"),
      note: `“Send nothing to subscribers” covers ${audiences} only while it’s on. ${firstPublication ? "Sending can resume before publication." : "If sending resumes before publication, incident followers may be notified even if you clear every box."}`,
    };
  }

  const summary = channels.length ? sentence(ordered(channels).map(channel => channel.short).join(", ")) : "No page channels";
  const webhooks = channels.length && !channels.includes("webhook") ? " · no page webhooks" : "";
  const followers = firstPublication ? null : channels.length ? "May notify incident followers" : "May still notify incident followers";
  const status = loading ? "Checking sending status…" : silent === undefined ? "Sending status unknown" : null;
  const choices = "These choices cover page subscribers and connected accounts." + (firstPublication ? "" : " Incident followers may receive updates, corrections and the resolution even if you clear every box.");
  return {
    banner, refresh, summary: status ?? summary, hint: hint(status, `${summary} selected${webhooks}`, followers),
    note: status ? `${loading ? "Checking whether sending is paused…" : "Couldn’t check whether sending is paused."} ${choices}` : firstPublication ? undefined : choices,
  };
}

/** NOTIFY-007: subscriber channels per update; the page, feed and widget always update. */
export function NotifyChannels({ channels, onChange, emailOff, note }: { channels: Channel[]; onChange: (channels: Channel[]) => void; emailOff: boolean; note?: string }) {
  const noteId = useId();
  return <fieldset className="option-group" aria-describedby={note ? noteId : undefined}>
    <legend className="sr-only">Notify</legend>
    {note ? <small id={noteId}>{note}</small> : null}
    <div className="channel-checks">{CHANNELS.map(channel => {
      const disabled = emailOff && channel.value === "email";
      return <label key={channel.value} className="checkbox-label"><input type="checkbox" disabled={disabled} checked={channels.includes(channel.value)} onChange={() => onChange(channels.includes(channel.value) ? channels.filter(item => item !== channel.value) : [...channels, channel.value])} />{disabled ? "Email (turned off)" : channel.label}</label>;
    })}</div>
  </fieldset>;
}

/** Now, Schedule or Backdate, and the time for the last two. Schedule… and Backdate… open it with their choice made. */
export function PublishTimingField({ timing, timezone, error, onChange, onError }: { timing: PublishTiming; timezone: string; error: string | null; onChange: (timing: PublishTiming) => void; onError: (message: string | null) => void }) {
  const setAt = (value: string) => { try { onChange({ ...timing, at: fromPageDateTime(value, timezone) }); onError(null); } catch (cause) { onChange({ ...timing, at: null }); onError((cause as Error).message); } };
  return <fieldset className="option-group publish-timing">
    <legend className="sr-only">Publish</legend>
    <div className="choice-row">{(["now", "schedule", "backdate"] as const).map(mode => <label key={mode} className="choice-pill"><input type="radio" name="publish-timing" checked={timing.mode === mode} onChange={() => { onChange({ mode, at: null }); onError(null); }} />{mode === "now" ? "Now" : mode === "schedule" ? "Schedule" : "Backdate"}</label>)}</div>
    {timing.mode === "schedule" ? <label className="form-label"><span className="sr-only">Scheduled publication</span><input aria-label="Scheduled publication date and time" type="datetime-local" value={toPageDateTime(timing.at, timezone)} onChange={(event) => setAt(event.target.value)} /><small>Stays private until then. <TimezoneHint timezone={timezone} />.</small></label> : null}
    {timing.mode === "backdate" ? <label className="form-label"><span className="sr-only">Past update time</span><input aria-label="Historical publication date and time" type="datetime-local" value={toPageDateTime(timing.at, timezone)} onChange={(event) => setAt(event.target.value)} /><small>Notifies no one. <TimezoneHint timezone={timezone} />.</small></label> : null}
    {error ? <FormError>{error}</FormError> : null}
  </fieldset>;
}
