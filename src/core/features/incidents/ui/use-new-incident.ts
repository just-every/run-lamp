import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type RefObject } from "react";

import { INCIDENT_CLAIM_STATES, type IncidentClaimState } from "../../../shared/incident-component-changes";
import type { IncidentFirstUpdateInput } from "../../../shared/schemas";
import type { RenderedIncidentUpdate } from "../renderer";
import type { IncidentPublication, IncidentPublicationResponse } from "../publication-status";
import type { IncidentsService } from "../service";
import type { IncidentTemplate } from "../template-repository";
import { appApi, useAppData } from "../../../app/client/ui/api";
import { PUBLIC_PAGE_PATH } from "../../page-settings/ui/status-page-selection";
import { typedInto } from "../../../app/client/ui/typed-before-hydration";
import { typedUpdate } from "./typed-update";
import type { Channel, PublishTiming } from "./publish-options";

declare module "@tanstack/react-router" {
  interface HistoryState { incidentNotice?: IncidentNotice }
}

/** What the incident page opens with after the new-incident screen, on that visit only. `publication` carries the operator's
 * notification and timing choices when the update stayed private (saved as a draft, or refused), so a retry offers what they
 * chose. A scheduled update needs none: the server holds its time and channels, and the incident page starts from them. */
export type IncidentNotice = { text?: string; error: boolean; publishedUpdate?: IncidentPublication; publication?: { channels: Channel[]; timing: PublishTiming; pagePaths: string[] } };
export type NewClaim = { componentId: string; state: IncidentClaimState | null; relationship: "Primary" | "Dependent" };
export interface NewIncident { title: string; claims: NewClaim[]; update: IncidentFirstUpdateInput; openedAt: string | null; channels: Channel[]; timing: PublishTiming; pagePaths: string[] }
type Created = Awaited<ReturnType<IncidentsService["create"]>>;

const STORAGE_KEY = "lamp.new-incident";
const blank: NewIncident = { title: "", claims: [], update: { lifecycle: "Investigating", affectedAudience: "", customerImpact: "", whatStillWorks: "", details: "", nextUpdateAt: null }, openedAt: null, channels: ["email"], pagePaths: [PUBLIC_PAGE_PATH], timing: { mode: "now", at: null } };

// Nothing exists on the server until Publish, so the tab keeps what was typed across a reload;
// leaving the screen in the app discards it, so the next new incident starts empty.
function restore(): NewIncident | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? "null") as Partial<NewIncident> | null;
    return saved && typeof saved.title === "string" && Array.isArray(saved.claims) ? { ...blank, ...saved, update: { ...blank.update, ...saved.update } } : null;
  } catch { return null; }
}
function remember(form: NewIncident | null) {
  try { if (form) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(form)); else window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* Storage may be unavailable; the form still works for this visit. */ }
}

/** The new-incident screen: one form that creates the incident with its first update and publishes it in one action. */
export function useNewIncident(emailOff: boolean, composer: RefObject<HTMLFormElement | null>, timezone: string) {
  const navigate = useNavigate();
  const { data: channelData } = useAppData<{ channels: unknown[] }>("/api/app/channels");
  const { data: socialData } = useAppData<{ postByDefault: boolean }>("/api/app/social");
  const [form, setForm] = useState<NewIncident>(blank);
  const [restored, setRestored] = useState(false);
  const touchedChannels = useRef(false);
  const [preview, setPreview] = useState<RenderedIncidentUpdate | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [timeErrors, setTimeErrors] = useState<{ nextUpdate: string | null; timing: string | null }>({ nextUpdate: null, timing: null });
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasChat = Boolean(channelData?.channels.length);

  useEffect(() => {
    const saved = restore();
    // What was typed while the page loaded is newer than the tab's copy, field by field (typed-update.ts).
    const { typed, timeError } = typedUpdate(composer.current, blank.update, timezone);
    const title = typedInto(composer.current?.elements.namedItem("title"), blank.title);
    if (timeError) setTimeErrors(current => ({ ...current, nextUpdate: timeError }));
    if (saved) touchedChannels.current = true;
    if (saved || title !== undefined || Object.keys(typed).length) setForm(current => {
      const opening = saved ?? current;
      return { ...opening, title: title ?? opening.title, update: { ...opening.update, ...typed } };
    });
    setRestored(true);
  // Once, as the screen takes over the fields it rendered.
  }, []);
  useEffect(() => { if (restored && !publishing) remember(form); }, [form, restored, publishing]);
  useEffect(() => () => remember(null), []);
  // Slack and Teams join the default selection once a chat channel exists, as on the incident composer.
  useEffect(() => { if (hasChat && !touchedChannels.current) setForm(current => current.channels.includes("chat") ? current : { ...current, channels: [...current.channels, "chat"] }); }, [hasChat]);

  useEffect(() => { if (restored && socialData?.postByDefault && !touchedChannels.current) setForm(current => current.channels.includes("social") ? current : { ...current, channels: [...current.channels, "social"] }); }, [restored, socialData?.postByDefault]);

  const selectedClaims = form.claims.flatMap(claim => claim.state ? [{ ...claim, state: claim.state }] : []);
  const claimsReady = selectedClaims.length > 0 && selectedClaims.length === form.claims.length;
  const previewBody = JSON.stringify({ title: form.title.trim(), components: selectedClaims.map(({ componentId, state }) => ({ componentId, state })), update: form.update });
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      appApi<{ preview: RenderedIncidentUpdate }>("/api/app/incidents/preview", { method: "POST", body: previewBody, signal: controller.signal })
        .then((response) => { if (!controller.signal.aborted) { setPreview(response.preview); setPreviewError(null); } })
        .catch((cause: unknown) => { if (!controller.signal.aborted) setPreviewError(cause instanceof Error ? cause.message : "Preview is unavailable."); });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [previewBody]);

  const setUpdate = <K extends keyof IncidentFirstUpdateInput>(field: K, value: IncidentFirstUpdateInput[K]) => {
    // Resolving removes the next-update field, so its error goes with it (UPDATE-001).
    if (field === "lifecycle" && value === "Resolved") setTimeErrors(current => ({ ...current, nextUpdate: null }));
    setForm(current => ({ ...current, update: { ...current.update, [field]: value, ...(field === "lifecycle" && value === "Resolved" ? { nextUpdateAt: null } : {}) } }));
  };
  const setChannels = (channels: Channel[]) => { touchedChannels.current = true; setForm(current => ({ ...current, channels })); };
  const { update } = form;
  const resolved = update.lifecycle === "Resolved";
  const publishable = Boolean(form.pagePaths.length && form.title.trim() && claimsReady && update.affectedAudience.trim() && update.customerImpact.trim() && (resolved || update.nextUpdateAt) && (form.timing.mode === "now" || form.timing.at)) && !timeErrors.nextUpdate && !timeErrors.timing;

  // UPDATE-009: a template fills the form and attaches its components with their states; nothing publishes.
  const applyTemplate = (template: IncidentTemplate) => {
    if (template.title.length > 250 || template.fieldsToShorten.length) return "Shorten this template in Settings before applying.";
    const wordingOnly = template.kind === "notice" || template.kind === "update";
    const claims = template.components.flatMap(component => component.componentId && (INCIDENT_CLAIM_STATES as readonly string[]).includes(component.state) ? [{ componentId: component.componentId, state: component.state as IncidentClaimState, relationship: component.relationship }] : []);
    if (!wordingOnly && template.lifecycle === "Resolved") setTimeErrors(current => ({ ...current, nextUpdate: null }));
    if (template.shouldSendNotifications !== null) touchedChannels.current = true;
    setForm(current => ({
      ...current,
      title: current.title.trim() || template.title,
      claims: [...current.claims.filter(claim => !claims.some(next => next.componentId === claim.componentId)), ...claims],
      update: { lifecycle: wordingOnly ? current.update.lifecycle : template.lifecycle, affectedAudience: wordingOnly && !template.affectedAudience ? current.update.affectedAudience : template.affectedAudience, customerImpact: template.customerImpact, whatStillWorks: template.whatStillWorks, details: template.details, nextUpdateAt: wordingOnly ? current.update.nextUpdateAt : template.lifecycle === "Resolved" || template.nextUpdateOffsetMinutes === null ? null : new Date(Date.now() + template.nextUpdateOffsetMinutes * 60_000).toISOString() },
      channels: template.shouldSendNotifications === null ? current.channels : template.shouldSendNotifications ? ["email", "webhook", ...(hasChat ? ["chat" as const] : []), ...(current.channels.includes("social") ? ["social" as const] : [])] : [],
    }));
    const skipped = template.components.filter(component => !claims.some(claim => claim.componentId === component.componentId)).map(component => component.componentName);
    if (wordingOnly) return "Template filled the private draft. Choose status and affected services before publishing.";
    return skipped.length ? `Template applied. Not attached: ${skipped.join(", ")}.` : template.nextUpdateOffsetMinutes === null && template.lifecycle !== "Resolved" ? "Template applied. Choose the next update time." : "Template applied.";
  };

  // Creates the incident with this update as its saved draft (UPDATE-005), or reports why not.
  const availableChannels = emailOff ? form.channels.filter(channel => channel !== "email") : form.channels;
  const channels = form.pagePaths.includes(PUBLIC_PAGE_PATH) ? availableChannels : [];
  const create = async () => {
    setPublishing(true); setError(null);
    try {
      const { incident } = await appApi<{ incident: Created }>("/api/app/incidents", { method: "POST", body: JSON.stringify({ title: form.title.trim(), ...(form.openedAt ? { openedAt: form.openedAt } : {}), components: selectedClaims, update, pagePaths: form.pagePaths }) });
      remember(null);
      return incident;
    } catch (cause) { setPublishing(false); setError(cause instanceof Error ? cause.message : "The incident could not be created."); return null; }
  };
  const savable = Boolean(form.pagePaths.length && form.title.trim() && claimsReady) && !publishing;
  // Keeps the private-draft path: the incident exists, unpublished, for review or for later.
  const saveDraft = async () => {
    if (!savable) return;
    const incident = await create();
    if (incident) await navigate({ to: "/app/incidents/$incidentId", params: { incidentId: incident.id }, state: (current) => ({ ...current, incidentNotice: { text: "Saved as a private draft.", error: false, publication: { channels: form.channels, timing: form.timing, pagePaths: form.pagePaths } } }) });
  };

  const publish = async () => {
    if (!publishable || publishing) return;
    const { timing } = form;
    if (timing.mode === "backdate" && timing.at && Date.parse(timing.at) >= Date.now()) { setError("A historical publication timestamp must be in the past."); return; }
    const incident = await create();
    if (!incident) return;
    // A refused publication leaves the update as the incident's saved draft, to fix there.
    const version = `${incident.draft?.id ?? "-"}:0`;
    let notice: IncidentNotice;
    try {
      if (timing.mode === "schedule") {
        await appApi(`/api/app/incidents/${incident.id}/draft/schedule`, { method: "POST", headers: { "If-Match": version }, body: JSON.stringify({ publishAt: timing.at, channels, pagePaths: form.pagePaths }) });
        notice = { text: "Update scheduled. It stays private until then.", error: false };
      } else {
        const { publication: publishedUpdate } = await appApi<IncidentPublicationResponse>(`/api/app/incidents/${incident.id}/publish`, { method: "POST", headers: { "If-Match": version }, body: JSON.stringify({ channels, pagePaths: form.pagePaths, ...(timing.mode === "backdate" ? { publishedAt: timing.at } : {}) }) });
        notice = { publishedUpdate, error: false };
      }
    } catch (cause) { notice = { text: `Not published: ${cause instanceof Error ? cause.message : "the update could not be published."}`, error: true, publication: { channels: form.channels, timing, pagePaths: form.pagePaths } }; }
    await navigate({ to: "/app/incidents/$incidentId", params: { incidentId: incident.id }, state: (current) => ({ ...current, incidentNotice: notice }) });
  };

  return { form, availableChannels, selectedClaims, setForm, setUpdate, setChannels, preview, previewError, timeErrors, setTimeErrors, publishable, publishing, error, publish, savable, saveDraft, applyTemplate };
}
