import { MaintenanceCancellation } from "./cancellation-controls";
import { importedMaintenanceUpdateLabel, importedMaintenanceChangeLines } from "../../../shared/imported-maintenance-update";
import { useMemo, useRef, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";

import { PUBLIC_PAGE_PATH, StatusPageSelection, statusPageNames, useStatusPages, type StatusPage } from "../../page-settings/ui/status-page-selection";
import type { ComponentsService } from "../../components";
import type { MaintenanceReminderChannel } from "../repository";
import type { MaintenanceService } from "../service";
import { appApi, useAppData } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { LoadingState, useOperatorTime, FormError } from "../../../app/client/ui/states";
import { EmptyState, ErrorState } from "../../../app/client/ui/lit-states";

import { TimezoneHint, usePageTimezone, toPageDateTime, fromPageDateTime } from "../../../app/client/ui/timezone";
import { windowInstant } from "./window-time";
import type { AnnouncedWindow } from "../window-history";
import { staleTitleWarning } from "../../../shared/maintenance-title";
import { MaintenanceAutomationSwitches } from "./automation-switches";
import { TextCustomers } from "../../sms/ui/text-customers";
import { SubscriberSilenceNotice } from "../../subscriber-silence/ui/subscriber-silence-notice";
import { WindowHistory, WorkTimes } from "./window-history";
import { ScheduledNoticePreviewPanel, WindowChangePreview } from "./scheduled-notice-preview";
import { SilentClose } from "./silent-close";

type MaintenanceResponse = { automation: { autoStart: boolean; autoComplete: boolean }; maintenance: Awaited<ReturnType<MaintenanceService["list"]>>; reminderChannels: MaintenanceReminderChannel[] };
type ComponentsResponse = { components: Awaited<ReturnType<ComponentsService["list"]>> };

const reminderChannelLabels: Record<MaintenanceReminderChannel, string> = { webhook: "Webhooks", sms: "SMS", slack: "Slack", teams: "Teams" };
const reminderChannelList = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

export function MaintenancePage() {
  const timezone = usePageTimezone();
  const { emailOff } = getRouteApi("/app").useLoaderData();
  const maintenance = useAppData<MaintenanceResponse>("/api/app/maintenance");
  const components = useAppData<ComponentsResponse>("/api/app/components");
  const pages = useStatusPages();
  const [pagePaths, setPagePaths] = useState([PUBLIC_PAGE_PATH]);
  const publicSelected = pagePaths.includes(PUBLIC_PAGE_PATH);
  const includeInternal = pagePaths.some(path => path !== PUBLIC_PAGE_PATH);
  const [title, setTitle] = useState(""); const [startsAt, setStartsAt] = useState(""); const [endsAt, setEndsAt] = useState(""); const [componentIds, setComponentIds] = useState<string[]>([]);
  const [affectedAudience, setAffectedAudience] = useState(""); const [customerImpact, setCustomerImpact] = useState("");
  const [social, setSocial] = useState(false);
  const [startChoice, setAutoStart] = useState<boolean | null>(null); const [completeChoice, setAutoComplete] = useState<boolean | null>(null);
  const autoStart = startChoice ?? maintenance.data?.automation.autoStart ?? true;
  const autoComplete = completeChoice ?? maintenance.data?.automation.autoComplete ?? true;
  const [error, setError] = useState<string | null>(null); const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const visible = useMemo(() => components.data?.components.filter(component => includeInternal || !component.internal || componentIds.includes(component.id)) ?? [], [componentIds, components.data, includeInternal]);
  if (maintenance.loading || components.loading) return <LoadingState />;
  if (maintenance.error || components.error) return <ErrorState onRetry={() => window.location.reload()}>{maintenance.error ?? components.error}</ErrorState>;
  if (!maintenance.data) return null;
  let startInstant: string | null = null, endInstant: string | null = null, timeError: string | null = null;
  try { startInstant = fromPageDateTime(startsAt, timezone); endInstant = fromPageDateTime(endsAt, timezone); } catch (cause) { timeError = (cause as Error).message; }
  const validWindow = Boolean(startInstant && endInstant && endInstant > startInstant);
  const comparableWindow = Boolean(startInstant && endInstant);
  const publicComponents = new Set(components.data?.components.filter(component => !component.internal).map(component => component.id));
  const scheduleBody = JSON.stringify({ title, affectedAudience, customerImpact, startsAt: startInstant, endsAt: endInstant, componentIds, pagePaths, autoStart, autoComplete, social: publicSelected && social });
  const canPreview = validWindow && pagePaths.length > 0 && componentIds.length > 0 && Boolean(title.trim() && affectedAudience.trim() && customerImpact.trim());
  const reminderChannels = reminderChannelList.format(maintenance.data.reminderChannels.map(channel => reminderChannelLabels[channel]));
  const schedule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validWindow || !pagePaths.length || saving) return;
    setSaving(true);
    setError(null);
    try {
      await appApi("/api/app/maintenance", {
        method: "POST",
        body: scheduleBody,
      });
      setTitle(""); setAffectedAudience(""); setCustomerImpact(""); setStartsAt(""); setEndsAt(""); setComponentIds([]);
      setPagePaths([PUBLIC_PAGE_PATH]); setAutoStart(null); setAutoComplete(null); setSocial(false);
      setPreviewOpen(false);
      maintenance.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Maintenance could not be scheduled.");
    } finally {
      setSaving(false);
    }
  };
  return <div className="page-stack">
    <section className="page-title-row"><div><h1>Maintenance</h1><p>Schedule planned work.</p></div></section>
    <SubscriberSilenceNotice />
    {error ? <FormError>{error}</FormError> : null}
    <div className="maintenance-workspace">
      <section className="data-card maintenance-record-card">
        <div className="card-heading"><div><h2>Planned work</h2></div><span className="count-label">{maintenance.data.maintenance.length} total</span></div>
        {maintenance.data.maintenance.length ? <div className="maintenance-list">{maintenance.data.maintenance.map(item => <MaintenanceRow
          key={`${item.id}:${item.startsAt}:${item.endsAt}:${item.autoStart}:${item.autoComplete}:${item.state}:${item.title}:${item.affectedAudience}:${item.customerImpact}`}
          item={item} publicComponents={publicComponents} pages={pages.data?.pages ?? []} refresh={maintenance.refresh} onError={setError} />)}</div> : <EmptyState>No maintenance planned.</EmptyState>}
      </section>
      <form id="schedule-maintenance" className="data-card maintenance-schedule-card" onSubmit={schedule}>
        <div className="card-heading"><div><h2>Schedule maintenance</h2></div></div>
        <p className="schedule-copy">{!publicSelected ? "Selected pages show this window. Public subscribers do not receive a reminder."
          : "Components show Maintenance when work begins."}
          {publicSelected && (!emailOff || reminderChannels) ? " Eligible subscribers receive a reminder 24 hours before the start if you schedule more than 24 hours ahead." : null}
          {publicSelected && emailOff ? ` Email is off. ${reminderChannels
            ? `${reminderChannels} can deliver the reminder.`
            : "No active non-email subscriptions are set up to receive the 24-hour reminder."}` : null}</p>
        <label className="form-label">Title<input required maxLength={250} value={title} onChange={event => setTitle(event.target.value)} placeholder="Database maintenance" /></label>
        <MaintenanceWordingFields affectedAudience={affectedAudience} customerImpact={customerImpact} onAudience={setAffectedAudience} onImpact={setCustomerImpact} disabled={saving} required />
        {(pages.data?.pages.length ?? 0) > 1 || pages.error ? <StatusPageSelection pages={pages} value={pagePaths} onChange={setPagePaths} disabled={saving} /> : null}
        <fieldset className="maintenance-components">
          <legend>Components</legend>
          {visible.map(component => <label className="checkbox-label" key={component.id}>
            <input type="checkbox" checked={componentIds.includes(component.id)} onChange={() => setComponentIds(current => current.includes(component.id) ? current.filter(id => id !== component.id) : [...current, component.id])} />{component.name}
          </label>)}
        </fieldset>
        <p><TimezoneHint timezone={timezone} />.</p>
        {timeError ? <FormError>{timeError}</FormError> : null}
        <div className="schedule-window">
          <label className="form-label">Starts<input required type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} /></label>
          <label className="form-label">Ends<input required type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} /></label>
        </div>
        <MaintenanceAutomationSwitches autoStart={autoStart} autoComplete={autoComplete} onAutoStart={setAutoStart} onAutoComplete={setAutoComplete} disabled={saving} />
        {publicSelected ? <label className="checkbox-label"><input type="checkbox" checked={social} disabled={saving} onChange={event => setSocial(event.target.checked)} />Post this notice to social accounts</label> : null}
        {comparableWindow ? <p className={`window-validation ${validWindow ? "is-valid" : ""}`}>{validWindow ? `${autoStart ? "Starts automatically." : "An operator starts this window."} ${autoComplete ? "Completes automatically." : "An operator completes this window."}` : "Choose an end time after the start time."}</p> : null}
        <div className="form-actions">
          <Button type="button" variant="secondary" aria-expanded={previewOpen} aria-controls={previewOpen ? "maintenance-notice-preview" : undefined} disabled={saving || (!previewOpen && !canPreview)} onClick={() => setPreviewOpen(open => !open)}>{previewOpen ? "Hide preview" : "Preview notice"}</Button>
          <Button type="submit" disabled={saving || !validWindow || componentIds.length === 0 || pagePaths.length === 0}>{saving ? "Scheduling…" : "Schedule window"}</Button>
        </div>
        {previewOpen ? <ScheduledNoticePreviewPanel requestBody={canPreview ? scheduleBody : null}
          components={visible.filter(component => componentIds.includes(component.id) && (!publicSelected || publicComponents.has(component.id))).map(component => component.name)}
          pageLabel={publicSelected ? "Public page" : statusPageNames(pages.data?.pages ?? [], pagePaths)}
          emailAvailable={publicSelected && !emailOff} /> : null}
      </form>
    </div>
  </div>;
}

function MaintenanceRow({ item, publicComponents, pages, refresh, onError }: { publicComponents: Set<string>; item: NonNullable<MaintenanceResponse["maintenance"]>[number]; pages: StatusPage[]; refresh: () => void; onError: (error: string | null) => void }) {
  const formatOperatorTime = useOperatorTime();
  const timezone = usePageTimezone();
  const localDate = (iso: string) => toPageDateTime(iso, timezone);
  const datesDisclosure = useRef<HTMLDetailsElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [startsAt, setStartsAt] = useState(localDate(item.startsAt)); const [endsAt, setEndsAt] = useState(localDate(item.endsAt)); const [saving, setSaving] = useState(false);
  const [affectedAudience, setAffectedAudience] = useState(item.affectedAudience ?? ""); const [customerImpact, setCustomerImpact] = useState(item.customerImpact ?? "");
  const [title, setTitle] = useState(item.title); const titleChanged = title.trim() !== item.title;
  const wordingChanged = affectedAudience !== (item.affectedAudience ?? "") || customerImpact !== (item.customerImpact ?? "");
  const wordingRequired = Boolean(affectedAudience || customerImpact || item.affectedAudience || item.customerImpact);
  const [autoStart, setAutoStart] = useState(item.autoStart); const [autoComplete, setAutoComplete] = useState(item.autoComplete);
  const [social, setSocial] = useState(false);
  const pagePaths = item.pagePaths ?? [PUBLIC_PAGE_PATH];
  const publicSelected = pagePaths.includes(PUBLIC_PAGE_PATH);
  const inProgress = item.state === "In progress";
  const automationChanged = autoStart !== item.autoStart || autoComplete !== item.autoComplete;
  const sameTimes = startsAt === localDate(item.startsAt) && endsAt === localDate(item.endsAt);
  let draft: AnnouncedWindow | null = null, timeError: string | null = null;
  try {
    const start = inProgress ? item.startsAt : windowInstant(startsAt, item.startsAt, timezone);
    const end = windowInstant(endsAt, item.endsAt, timezone);
    if (start && end) draft = { startsAt: start, endsAt: end, previousEndsAt: item.endsAt };
  } catch (cause) {
    timeError = cause instanceof Error ? cause.message : "Enter a valid date and time in the page time zone.";
  }
  const shorter = inProgress && draft && Date.parse(draft.endsAt) < Date.parse(item.endsAt);
  const titleWarning = draft ? staleTitleWarning(title, draft, timezone) : null;
  const preview = draft && !shorter && Date.parse(draft.endsAt) > Date.parse(draft.startsAt) && title.trim()
    && (!wordingRequired || (affectedAudience.trim() && customerImpact.trim())) ? draft : null;
  const previewId = `window-preview-${item.id}`;
  const titleField = <><label className="form-label">Title<input aria-label={`${item.reference} title`} required maxLength={250} disabled={saving} value={title} onChange={event => setTitle(event.target.value)} /></label>{titleWarning ? <p className="window-validation" role="status">{titleWarning}</p> : null}</>;
  const reschedule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return onError(timeError ?? "Enter a start and end time.");
    if (saving || shorter) return;
    setSaving(true);
    onError(null);
    try {
      await appApi(`/api/app/maintenance/${item.id}/window`, {
        method: "PUT",
        body: JSON.stringify({
          startsAt: draft.startsAt, endsAt: draft.endsAt, autoStart, autoComplete, social: publicSelected && social,
          ...(titleChanged ? { title } : {}), ...(wordingChanged ? { affectedAudience, customerImpact } : {}),
        }),
      });
      refresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Maintenance window could not be changed.");
    } finally { setSaving(false); }
  };
  const resetDates = () => { setPreviewOpen(false); setStartsAt(localDate(item.startsAt)); setEndsAt(localDate(item.endsAt)); setAutoStart(item.autoStart); setAutoComplete(item.autoComplete); setAffectedAudience(item.affectedAudience ?? ""); setCustomerImpact(item.customerImpact ?? ""); setTitle(item.title); setSocial(false); if (datesDisclosure.current) { datesDisclosure.current.open = false; datesDisclosure.current.querySelector("summary")?.focus(); } };
  const start = async () => { setSaving(true); onError(null); try { await appApi(`/api/app/maintenance/${item.id}/start`, { method: "POST" }); refresh(); } catch (cause) { onError(cause instanceof Error ? cause.message : "Maintenance could not be started."); } finally { setSaving(false); } };
  const complete = async () => { setSaving(true); onError(null); try { await appApi(`/api/app/maintenance/${item.id}/complete`, { method: "POST" }); refresh(); } catch (cause) { onError(cause instanceof Error ? cause.message : "Maintenance could not be completed."); } finally { setSaving(false); } };
  const buttonLabel = inProgress
    ? !sameTimes ? "Extend window" : wordingChanged || titleChanged ? "Save changes" : "Save automation"
    : !sameTimes ? "Reschedule" : wordingChanged || titleChanged || social || !automationChanged ? "Save changes" : "Save automation";
  return <article className="maintenance-row">
    <div>
      <span className="record-ref">{item.reference}</span>
      <h3>{item.title}</h3>
      <p>Scheduled window {formatOperatorTime(item.startsAt)} – {formatOperatorTime(item.endsAt)}</p>
      <WorkTimes item={item} timezone={timezone} />
      <p>{item.components.map(component => component.componentName).join(", ") || "No components"}</p>
      {pages.length > 1 || !publicSelected ? <p>Pages: {statusPageNames(pages, pagePaths)}</p> : null}
      {item.overrunning ? <p className="overrun-note">Running longer than planned since {formatOperatorTime(item.endsAt)}.</p> : null}
    </div>
    <div className="maintenance-actions">
      <span className={`state-pill state-${item.state.toLowerCase().replaceAll(" ", "-")}`}>{item.state}</span>
      {item.state === "Scheduled" || inProgress ? <>
        <details className="maintenance-date-editor" ref={datesDisclosure}>
          <summary>{inProgress ? "Extend window" : "Change dates"}</summary>
          <form className="row-window" onSubmit={reschedule}>
            <p><TimezoneHint timezone={timezone} />.{inProgress ? " The start stays the same." : ""}</p>
            {!inProgress && <label className="form-label">New start<input aria-label={`${item.reference} start`} type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} /></label>}
            <label className="form-label">New end<input aria-label={`${item.reference} end`} type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} /></label>
            {inProgress && timeError && <p className="window-validation" role="status">{timeError}</p>}
            {shorter && <p role="status">Choose a later end to extend this window. If the work has finished, use Complete maintenance.</p>}
            {titleField}
            <MaintenanceWordingFields affectedAudience={affectedAudience} customerImpact={customerImpact} onAudience={setAffectedAudience} onImpact={setCustomerImpact} disabled={saving} required={wordingRequired} />
            <MaintenanceAutomationSwitches autoStart={autoStart} autoComplete={autoComplete} onAutoStart={setAutoStart} onAutoComplete={setAutoComplete} disabled={saving} showStart={!inProgress} />
            {publicSelected ? <label className="checkbox-label"><input type="checkbox" checked={social} disabled={saving} onChange={event => setSocial(event.target.checked)} />Post this notice to social accounts</label> : null}
            <div className="form-actions">
              <Button type="button" variant="secondary" disabled={saving} onClick={resetDates}>Cancel changes</Button>
              <Button type="button" variant="secondary" disabled={saving || (!previewOpen && !preview)}
                aria-expanded={previewOpen} aria-controls={previewOpen ? previewId : undefined} onClick={() => setPreviewOpen(open => !open)}>
                {previewOpen ? "Hide preview" : "Preview notice"}
              </Button>
              <Button type="submit" variant="secondary" disabled={saving || Boolean(shorter) || (inProgress && (!draft || (sameTimes && !automationChanged && !wordingChanged && !titleChanged)))}>{buttonLabel}</Button>
            </div>
            {previewOpen && <aside id={previewId} aria-label="Window change preview" style={{ gridColumn: "1 / -1", minWidth: 0 }}>
              <WindowChangePreview window={preview} title={title.trim()} affectedAudience={affectedAudience.trim()} customerImpact={customerImpact.trim()}
                components={item.components.filter(component => !publicSelected || (component.componentId && publicComponents.has(component.componentId))).map(component => component.componentName)}
                timezone={timezone} inProgress={inProgress} pageLabel={publicSelected ? "Public page" : statusPageNames(pages, pagePaths)} />
            </aside>}
          </form>
        </details>
        {inProgress
          ? <Button type="button" variant="secondary" disabled={saving} onClick={complete}>Complete maintenance</Button>
          : <Button type="button" variant="secondary" disabled={saving} onClick={start}>Start maintenance</Button>}
      </> : null}
    </div>
    <WindowHistory item={item} timezone={timezone} />
    {item.textCustomersLeftOut ? <TextCustomers count={item.textCustomersLeftOut} path={`/api/app/maintenance/${item.id}/texts`} notTold="have not heard about this work" sent={refresh} /> : null}<SilentClose item={item} refresh={refresh} /><MaintenanceCancellation item={item} refresh={refresh} />{item.importedUpdates?.length > 0 && <details><summary>{item.importedUpdates.length} imported updates</summary>{item.importedUpdates.map(update => <section key={update.id}><strong>{importedMaintenanceUpdateLabel(update)}</strong>{" · "}<time dateTime={update.publishedAt}>{new Date(update.publishedAt).toLocaleString(undefined, { timeZone: timezone })}</time><p>{update.body}</p>{importedMaintenanceChangeLines(update).map((line, index) => <p key={index}>{line}</p>)}</section>)}</details>}
  </article>;

}

function MaintenanceWordingFields({ affectedAudience, customerImpact, onAudience, onImpact, disabled, required }: { affectedAudience: string; customerImpact: string; onAudience: (value: string) => void; onImpact: (value: string) => void; disabled: boolean; required: boolean }) {
  return <><label className="form-label">Affected audience<textarea aria-label="Affected audience" required={required} maxLength={250} rows={2} disabled={disabled} value={affectedAudience} onChange={event => onAudience(event.target.value)} /></label><label className="form-label">Customer impact<textarea aria-label="Customer impact" required={required} maxLength={250} rows={2} disabled={disabled} value={customerImpact} onChange={event => onImpact(event.target.value)} /></label></>;
}
