// Synthetic response bodies for Northstar Cérès. No account or network access.
import { writeFileSync } from "node:fs";

const pageId = 74210;
const organizationId = "38084";
const teamId = "t842";
const host = "ceres-status.example.com";
const origin = "https://incidents.betterstack.com";
const pagePath = `${origin}/api/v2/status-pages/${pageId}`;
const resourcesPath = `${origin}/api/v4/status-pages/${pageId}/resources`;
const subscribersPath = `${pagePath}/subscribers`;
const teamPath = "https://betterstack.com/api/v3/team-members";
const row = (type, id, attributes) => ({ id: String(id), type, attributes });
const write = (name, body) => writeFileSync(new URL(`${name}.json`, import.meta.url), `${JSON.stringify(body, null, 2)}\n`);

function writeList(name, url, rows, size = 50) {
  const last = Math.max(1, Math.ceil(rows.length / size));
  const address = (page) => `${url}${url.includes("?") ? "&" : "?"}page=${page}${size === 50 ? "" : `&per_page=${size}`}`;
  for (let page = 1; page <= last; page++) {
    write(page === 1 ? name : `${name}-${page}`, {
      data: rows.slice((page - 1) * size, page * size),
      pagination: {
        first: address(1),
        last: address(last),
        prev: page > 1 ? address(page - 1) : null,
        next: page < last ? address(page + 1) : null,
        total_count: rows.length,
      },
    });
  }
}

const sections = ["Plateforme européenne", "Americas", "アジア太平洋", null].map((name, position) =>
  row("status_page_section", pageId + position + 1, { name, position, status_page_id: pageId }),
);

const resourceNames = [
  "API publique", "Tableau de bord", "Connecteurs", "Webhooks",
  "Customer API", "Dashboard", "Data delivery", "Authentication",
  "API publique", "ダッシュボード", "Object storage", "Scheduled jobs",
  "Support centre", "Documentation", "Web console", "Batch exchange",
];
const resourceTypes = ["Monitor", "Heartbeat", "MonitorGroup", "ManuallyTrackedItem"];
const resources = resourceNames.map((public_name, index) => {
  const section = sections[Math.floor(index / 4)];
  const departedOperatorRule = index === 2 ? {
    mark_as_down_for: "incident_matching_metadata",
    mark_as_down_metadata_rule: { key: "On-call owner", values: [{ type: "User", item_id: null }] },
  } : { mark_as_down_for: resourceTypes[index % 4] === "ManuallyTrackedItem" ? "no_incident" : "any_incident" };
  return row("status_page_resource", 74210100 + index, {
    status_page_section_id: section.id,
    resource_id: String(930700 + index),
    resource_type: resourceTypes[index % 4],
    catalog_reference: null,
    chart_id: null,
    public_name,
    explanation: index === 0 ? "Point d’entrée des intégrations européennes — de Paris à Montréal." : null,
    history: true,
    widget_type: "history",
    position: index % 4,
    ...departedOperatorRule,
    mark_as_degraded_for: "no_incident",
    availability: index === 0 ? 0.99963 : 1,
    status: index === 0 ? "degraded" : "operational",
    ongoing_incident_ids: [],
    status_history: index === 0 ? [
      { day: "2026-10-31", status: "operational", downtime_duration: 0, maintenance_duration: 0 },
      { day: "2026-11-01", status: "downtime", downtime_duration: 1020, maintenance_duration: 0 },
    ] : [],
  });
});

write("status-page", {
  data: row("status_page", pageId, {
    organization_id: organizationId,
    company_name: "Northstar Cérès",
    company_url: "https://ceres.example.com",
    subdomain: "northstar-ceres",
    timezone: "Pacific Time (US & Canada)",
    custom_domain: host,
    contact_url: "https://support.example.com/ceres",
    logo_url: "https://archive.example.com/brand/ceres-logo.png",
    logo_remote_url: "https://archive.example.com/brand/ceres-logo.png",
    dark_logo_url: null,
    dark_logo_remote_url: null,
    favicon_url: null,
    favicon_remote_url: null,
    custom_css: null,
    custom_javascript: null,
    google_analytics_id: null,
    min_incident_length: 180,
    subscribable: true,
    hide_from_search_engines: false,
    password_enabled: false,
    require_sso: false,
    published: true,
    history: 90,
    treat_not_monitored_as_operational: false,
    design: "v1",
    theme: "light",
    layout: "vertical",
    automatic_reports: false,
    status_page_group_id: null,
    whitelabeled: false,
    announcement: null,
    announcement_embed_visible: false,
    announcement_embed_link: null,
    announcement_embed_css: null,
    navigation_links: [{ text: "Aide / Help", href: "https://support.example.com/ceres" }],
    ip_allowlist: [],
    sections: sections.map(({ id, attributes }) => ({
      id,
      name: attributes.name,
      resources: resources.filter((resource) => resource.attributes.status_page_section_id === id)
        .map(({ id: resourceId, attributes: a }) => ({
          id: resourceId,
          resource_type: a.resource_type,
          resource_id: a.resource_id,
          catalog_reference: a.catalog_reference,
          chart_id: a.chart_id,
          public_name: a.public_name,
          explanation: a.explanation,
          widget_type: a.widget_type,
          mark_as_down_for: a.mark_as_down_for,
          mark_as_down_metadata_rule: a.mark_as_down_metadata_rule ?? null,
          mark_as_degraded_for: a.mark_as_degraded_for,
          mark_as_degraded_metadata_rule: null,
        })),
    })),
    aggregate_state: "degraded",
    public_url: `https://${host}/`,
    created_at: "2025-06-05T16:30:00.000Z",
    updated_at: "2026-11-30T17:25:00.000Z",
  }),
});
writeList("sections", `${pagePath}/sections`, sections);
writeList("resources", resourcesPath, resources, 10);

const windowDates = [
  ["2026-11-09T02:30:00.000Z", "2026-11-09T04:00:00.000Z", "2026-11-09T04:05:00.000Z"],
  ["2026-11-21T03:30:00.000Z", "2026-11-21T05:00:00.000Z", "2026-11-21T05:03:00.000Z"],
  ["2026-12-22T01:15:00.000Z", "2026-12-22T03:00:00.000Z", "2026-12-22T03:05:00.000Z"],
];
const reportKinds = [
  "Échecs intermittents à l’export — 東京",
  "Customer API latency",
  "Customer API latency",
  "Webhook retry backlog",
  "Interruption des exports",
  "Late availability notifications",
  "Authentication errors in Montréal",
  "Slow object storage reads",
];
const incidentResourceOffsets = [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14];
const reports = [];
for (let index = 0; index < 27; index++) {
  const id = 74210500 + index;
  const maintenance = index >= 24;
  const unresolved = index === 23;
  const automatic = !maintenance && index !== 0 && index % 5 === 0;
  const window = maintenance ? windowDates[index - 24] : null;
  const day = String(index + 1).padStart(2, "0");
  const started = window?.[0] ?? (index === 0 ? "2026-11-01T08:55:00.000Z" : `2026-11-${day}T17:00:00.000Z`);
  const title = maintenance ? ["Rotation des clés — Reykjavík", "Object storage metadata maintenance", "Maintenance planifiée — décembre"][index - 24]
    : unresolved ? "Degraded response times for API publique"
    : reportKinds[index % reportKinds.length];
  const affected = (status) => [{
    status_page_resource_id: resources[unresolved ? 0 : incidentResourceOffsets[index % incidentResourceOffsets.length]].id,
    status,
  }];
  const startStatus = !automatic && (index % 2 || unresolved) ? "degraded" : "downtime";
  const finalStatus = maintenance ? "maintenance" : unresolved ? "degraded" : "resolved";
  let messages = maintenance
    ? ["We will rotate the gateway keys during the planned window.", "Key rollout is underway.", "Rotation completed. All synthetic probes are passing."]
    : [`We are investigating ${title}.`, unresolved ? "Mitigation is in place and the team continues to monitor elevated latency." : "The service has recovered and queue processing has returned to normal."];
  if (index === 0) messages = [
    "Des exports échouent pour certains clients après la bascule de capacité.\n\n"
      + "À 01 h 55, l’équipe a observé que les requêtes partitionnées reprenaient sur la file secondaire. Les accusés de réception continuaient, mais certaines demandes ont expiré après trois tentatives.\n\n".repeat(17)
      + "Le [relevé historique](https://archive.example.com/retired/export-74210500.pdf) appartient à l’ancien dossier d’incident.",
    "Rétabli à 01 h 12 (heure standard du Pacifique) — 東京 fonctionne normalement.",
  ];
  if (window && index === 26) messages = ["The maintenance window is scheduled. No customer action is needed."];
  const published = window
    ? [`2026-11-${index === 24 ? "07" : index === 25 ? "19" : "27"}T17:04:00.000Z`, window[0], window[2]]
    : [started, index === 0 ? "2026-11-01T09:12:00.000Z" : `2026-11-${day}T17:35:00.000Z`];
  const updates = messages.map((message, updateIndex) => row("status_update", id * 10 + updateIndex, {
    status_report_id: id,
    message,
    affected_resources: maintenance ? [] : affected(updateIndex === 0 ? startStatus : finalStatus),
    published_at: published[updateIndex],
    published_at_timezone: index === 0 ? "Pacific Time (US & Canada)" : maintenance ? "Kathmandu" : null,
    notify_subscribers: automatic || updateIndex === 0,
  }));
  const report = {
    ...row("status_report", id, {
      status_page_id: pageId,
      title,
      report_type: maintenance ? "maintenance" : automatic ? "automatic" : "manual",
      starts_at: started,
      ends_at: window?.[1] ?? null,
      affected_resources: affected(finalStatus),
      aggregate_state: finalStatus,
    }),
    relationships: { status_updates: { data: updates.map(({ id: updateId, type }) => ({ id: updateId, type })) } },
  };
  reports.push(report);
  if (index === 0 || index === 24) writeList(`status-updates-${id}`, `${pagePath}/status-reports/${id}/status-updates`, updates, index === 24 ? 2 : 50);
  if (index !== 24) write(`status-report-${id}`, { data: report, included: updates });
}
// Reports are exported oldest first, by starts_at.
reports.sort((a, b) => Date.parse(a.attributes.starts_at) - Date.parse(b.attributes.starts_at));
writeList("status-reports", `${pagePath}/status-reports`, reports, 15);

const customers = ["ari.ng", "zoe.meyer", "lumina.care", "mira.khan"];
const subscribers = Array.from({ length: 104 }, (_, index) => {
  const created_at = "2026-10-15T08:25:16.000Z";
  const confirmed_at = index === 51 || index === 103 ? null : "2026-10-15T08:29:41.000Z";
  return row("status_page_subscriber", 74210800 + index, {
    status_page_id: pageId,
    email: `${customers[index] ?? `ceres.customer${index + 1}`}@example.com`,
    status_page_resource_ids: index % 2 === 0 ? [] : [Number(resources[index % resources.length].id), Number(resources[(index + 2) % resources.length].id)],
    created_at,
    confirmed_at,
    updated_at: confirmed_at ?? created_at,
  });
});
writeList("subscribers", subscribersPath, subscribers);

const members = [
  ["ines.varela", "Inés", "Varela", "admin"],
  ["luca.bianchi", "Luca", "Bianchi", "admin"],
  ["sofia.lind", "Sofia", "Lind", "team_lead"],
  ["hana.sato", "花", "佐藤", "team_lead"],
  ["chioma.okafor", "Chioma", "Okafor", "responder"],
  ["emile.roy", "Émile", "Roy", "responder"],
  ["rahul.sen", "Rahul", "Sen", "responder"],
  ["lina.alnajjar", "لينا", "النجار", "responder"],
  ["avery.north", "Avery", null, "responder"],
  ["samira.farid", "Samira", "Farid", "member"],
  ["jo.hall", "Jo", "Hall", "billing_admin"],
  ["laura.vega", "Laura", "Vega", "custom"],
];
const roles = { admin: "101", billing_admin: "102", team_lead: "103", responder: "104", member: "105", custom: "206" };
const team = members.map(([address, first_name, last_name, role], index) => row("team_member", `u${84201 + index}`, {
  email: `${address}@example.com`,
  first_name,
  last_name,
  role,
  role_id: roles[role],
  mobile_app_platforms: index === 5 ? ["ios"] : [],
  phone_numbers: index === 5 ? ["+12025550142"] : [],
  invited_at: null,
  created_at: `2025-06-${String(index + 1).padStart(2, "0")}T16:30:00.000Z`,
  team_id: teamId,
}));
for (const [email, role] of [["esperanza.diaz@example.com", "responder"], ["tariq.noor@example.com", null]]) {
  team.push(row("invitation", email, {
    email, role, role_id: role === null ? roles.custom : roles[role],
    invited_at: "2026-11-23T16:30:00.000Z", team_id: teamId,
  }));
}
writeList("team-members", `${teamPath}?organization_id=${organizationId}&team_id=${teamId}`, team, 8);
