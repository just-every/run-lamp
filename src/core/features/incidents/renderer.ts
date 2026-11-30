import { componentStateLabel } from "../../shared/component-state-label";
import type { IncidentLifecycle } from "../../shared/domain";
import type { PublishedIncidentComponentChange } from "../../shared/incident-component-changes";

export interface IncidentUpdateRenderInput {
  incidentReference: string;
  incidentTitle: string;
  lifecycle: IncidentLifecycle;
  affectedAudience: string;
  customerImpact: string;
  whatStillWorks: string;
  details: string;
  nextUpdateAt: string | null;
  /** Public and email surfaces supply their configured-zone representation. */
  nextUpdateDisplay?: string | null;
  componentChanges?: PublishedIncidentComponentChange[];
}

export interface RenderedIncidentUpdate {
  impactExplanation?: string;
  public: {
    heading: string;
    lifecycle: IncidentLifecycle;
    fields: Array<{ label: string; value: string; instant?: string }>;
  };
  email: {
    subject: string;
    plainText: string;
    displayText?: string;
    from?: string;
    replyTo?: string;
    logoUrl?: string;
    logoAlt?: string;
    html?: string;
    deliverySuppressed?: boolean;
    deliveryNotice?: string;
  };
}

function names(list: string[]) {
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]!;
}

/** One line per kind of change, naming every component that made it: fourteen components moving from Slow to Working
 *  read as one line, not fourteen. */
export function componentChangeLines(changes: PublishedIncidentComponentChange[] = []): string[] {
  const lines = new Map<string, { names: string[]; text: (subject: string, many: boolean) => string }>();
  for (const change of changes.filter(change => !change.internal && change.previousState !== change.newState)) {
    const remaining = change.remainingState && change.remainingState !== "Operational" ? change.remainingState : null;
    const key = remaining ? `remains ${remaining}` : `${change.previousState} → ${change.newState}`;
    const line = lines.get(key) ?? { names: [], text: remaining
      ? (subject, many) => `${subject}: ${many ? "remain" : "remains"} ${remaining === "Under maintenance" ? "in maintenance" : componentStateLabel(remaining).toLowerCase()} after this incident was resolved.`
      : subject => `${subject}: ${componentStateLabel(change.previousState)} → ${componentStateLabel(change.newState)}` };
    line.names.push(change.name);
    lines.set(key, line);
  }
  return [...lines.values()].map(line => line.text(names(line.names), line.names.length > 1));
}

/** UPDATE-002 uses the same plain wording fields for incident and maintenance notices. */
export function renderImpactWording(input: Pick<IncidentUpdateRenderInput, "affectedAudience" | "customerImpact">) {
  return [
    { label: "Who is affected", value: input.affectedAudience },
    { label: "Customer impact", value: input.customerImpact },
  ];
}

export function renderIncidentUpdate(input: IncidentUpdateRenderInput): RenderedIncidentUpdate {
  const fields = [
    ...renderImpactWording(input).map(field => field.label === "Customer impact" && input.lifecycle === "Resolved" ? { ...field, label: "Update" } : field),
    { label: "What still works", value: input.whatStillWorks },
    // A time is promised or the field is left out: "not yet committed" means nothing to a customer.
    ...(input.lifecycle === "Resolved" || !input.nextUpdateAt ? [] : [{ label: "Next update by", value: input.nextUpdateDisplay ?? input.nextUpdateAt, instant: input.nextUpdateAt }]),
    { label: "Additional details", value: input.details },
    ...componentChangeLines(input.componentChanges).map(value => ({ label: "Component state", value })),
  ].filter((field) => field.value.length > 0);
  const heading = `${input.incidentReference}: ${input.incidentTitle}`;

  return {
    public: { heading, lifecycle: input.lifecycle, fields },
    email: {
      // A resolution says so in the subject; earlier updates keep the incident's own subject so the thread stays together.
      subject: `[${input.incidentReference}] ${input.lifecycle === "Resolved" ? "Resolved: " : ""}${input.incidentTitle}`,
      plainText: [heading, `Status: ${input.lifecycle}`, ...fields.map((field) => `${field.label}: ${field.value}`)].join("\n\n"),
    },
  };
}
