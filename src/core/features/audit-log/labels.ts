/** Presentation only: the recorded codes remain the filter and export keys. */
const actionLabels: Record<string, string> = {
  published: "Published an incident update",
  "notice-published": "Published a maintenance notice",
  "closed-silently": "Closed maintenance without telling anybody",
  "text-customers-included": "Texted customers an agent could not",
  invited: "Invited an operator",
  "access-revoked": "Revoked operator access",
  "access-denied": "Denied access",
  "owner-profile-changed": "Changed owner details",
  "role-changed": "Changed an operator role",
  "state-changed": "Changed a component state",
  "components-changed": "Changed incident components",
  "impact-changed": "Changed incident impact",
  corrected: "Published a correction",
  retitled: "Changed an unpublished incident title",
  reworded: "Edited published wording",
  deleted: "Removed an item",
  erased: "Erased personal data",
  created: "Created an item",
  updated: "Updated an item",
  expired: "Expired a pending subscription",
  "import-approved": "Approved an import",
};

export function auditRecordLabel(value: string): string {
  const words = value.replace(/[._-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function auditActionLabel(action: string): string {
  return actionLabels[action] ?? auditRecordLabel(action);
}
