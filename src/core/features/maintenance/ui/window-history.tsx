import { durationText, publicTime } from "../../public-snapshot/format";
import type { MaintenanceView } from "../service";
import { maintenanceNoticeLabel, noticeWording, recordedWork } from "../window-history";

export function WorkTimes({ item, timezone }: { item: MaintenanceView; timezone: string }) {
  if (item.state !== "Completed") return null;
  const { startedAt, completedAt, unconfirmed } = recordedWork(item);
  const time = (at: string) => <time dateTime={at}>{publicTime(at, timezone)}</time>;
  if (!completedAt) return <p>Completion time {unconfirmed ? "unconfirmed" : "unavailable"}</p>;
  return startedAt
    ? <p><strong>Recorded work</strong> {time(startedAt)} – {time(completedAt)} · {durationText(startedAt, completedAt)}</p>
    : <p>Recorded completion {time(completedAt)}</p>;
}

export function WindowHistory({ item, timezone }: { item: MaintenanceView; timezone: string }) {
  if (!item.notices.length) return null;
  const time = (at: string) => <time dateTime={at}>{publicTime(at, timezone)}</time>;
  return <details className="maintenance-history">
    <summary>Window history ({item.notices.length})</summary>
    <div className="page-stack">{item.notices.map((notice, index) => {
      const plan = item.announcedWindows?.[notice.id];
      const kind = maintenanceNoticeLabel(notice.kind, plan);
      const { heading, fields } = noticeWording(notice, item, item.notices[index + 1]?.body);
      return <section key={notice.id}>
        <h4>{kind.charAt(0).toUpperCase() + kind.slice(1)} · {time(notice.publishedAt)}</h4>
        {heading && <p>{heading.label} <strong>{heading.title}</strong></p>}
        {plan ? <p>
          {kind === "extended" && plan.previousEndsAt
            ? <>Previous end {time(plan.previousEndsAt)} · New end {time(plan.endsAt)}</>
            : <>Announced window {time(plan.startsAt)} – {time(plan.endsAt)}</>}
          {" "}({durationText(plan.startsAt, plan.endsAt)} planned)
        </p> : ["scheduled", "rescheduled"].includes(kind) && <p>Window at announcement unavailable</p>}
        {fields.map(({ label, value }, index) => <p key={index}>
          {label && <strong>{label} </strong>}{kind === "completed" && label ? <q>{value}</q> : value}
        </p>)}
      </section>;
    })}</div>
  </details>;
}
