import { z } from "zod";
import { maintenanceNoticeDetails } from "../../shared/maintenance-notice";

const instant = z.iso.datetime({ offset: true });
export function validInstant(value: string | null | undefined) {
  return value && instant.safeParse(value).success && Number.isFinite(Date.parse(value)) ? value : null;
}

export interface AnnouncedWindow {
  startsAt: string;
  endsAt: string;
  /** Before work starts either bound can change. During work only the end can move. */
  previousStartsAt?: string;
  previousEndsAt?: string;
}

type Notice = { kind: string; publishedAt: string };
type RecordedWindow = { state: string; endsAt: string; completedAt: string | null; notices: Notice[] };

/** A timer's estimate and the publication time of the schedule are not evidence of work. */
export function recordedWork(item: RecordedWindow) {
  const startedAt = validInstant(item.notices.find(notice => notice.kind === "started")?.publishedAt);
  const completedAt = validInstant(item.completedAt);
  const end = validInstant(item.endsAt);
  // An import or a silent close of unstarted work can copy the planned end into completedAt.
  const unconfirmed = !!completedAt && !!end && Date.parse(completedAt) === Date.parse(end)
    && !item.notices.some(notice => notice.kind === "completed");
  if (item.state !== "Completed" || !completedAt || unconfirmed) {
    return { completedAt: null, startedAt: null, unconfirmed };
  }
  return { completedAt, startedAt: startedAt && Date.parse(startedAt) <= Date.parse(completedAt) ? startedAt : null, unconfirmed };
}

export function maintenanceNoticeLabel(kind: string, plan?: AnnouncedWindow) {
  if (kind !== "rescheduled" || !plan?.previousEndsAt) return kind;
  if (plan.previousStartsAt) {
    const moved = Date.parse(plan.previousStartsAt) !== Date.parse(plan.startsAt) || Date.parse(plan.previousEndsAt) !== Date.parse(plan.endsAt);
    return moved ? "rescheduled" : "updated";
  }
  return Date.parse(plan.endsAt) > Date.parse(plan.previousEndsAt) ? "extended" : "updated";
}

/** A native notice freezes the title in its first paragraph. Comparing consecutive
 * announcements pins a rename to the edit that made it, even if the title changes again. */
export function noticeWording({ body, kind }: { body: string; kind: string }, item: { reference: string; title: string }, previousBody?: string) {
  const prefix = item.reference + ": ";
  const titleOf = (text?: string) => text?.startsWith(prefix) ? text.slice(prefix.length).split("\n\n", 1)[0] : null;
  const title = titleOf(body), previous = titleOf(previousBody);
  const heading = title && previous && title !== previous ? { label: "Title changed to", title }
    : title && title !== item.title ? { label: "Announced as", title } : null;
  const fields = maintenanceNoticeDetails(body, item.reference, title || item.title);
  if (kind === "completed") {
    for (const field of fields) {
      if (field.label === "Who is affected") field.label = "Who was affected";
      if (field.label === "Customer impact") field.label = "Impact during maintenance (earlier notice)";
    }
  }
  return { heading, fields };
}

export type WindowColumn = { windowJson?: string | null };

/** Keep the projection alongside the existing notices. Never change the frozen body
 * or include the audit data in the notice records used by other surfaces. */
export function projectNoticeWindows<T extends { id: string } & WindowColumn>(rows: T[]) {
  const announcedWindows: Record<string, AnnouncedWindow> = {};
  const notices = rows.map(({ windowJson, ...notice }) => {
    if (windowJson) {
      let value;
      try { value = JSON.parse(windowJson); } catch { return notice; }
      const startsAt = validInstant(value?.startsAt), endsAt = validInstant(value?.endsAt);
      const previousStartsAt = validInstant(value?.previousStartsAt), previousEndsAt = validInstant(value?.previousEndsAt);
      if (startsAt && endsAt && Date.parse(endsAt) > Date.parse(startsAt)) {
        announcedWindows[notice.id] = {
          startsAt, endsAt, ...(previousStartsAt ? { previousStartsAt } : {}), ...(previousEndsAt ? { previousEndsAt } : {}),
        };
      }
    }
    return notice;
  });
  return Object.keys(announcedWindows).length ? { notices, announcedWindows } : { notices };
}
