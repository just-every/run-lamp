import type { InstallerLayout } from "../../../../management/integration/first-run";
import type { LiveStatusService } from "./live-status";
import type { ComponentsService } from "../components";
import type { IncidentsService } from "../incidents";
import type { MaintenanceService } from "../maintenance";

export interface OverviewService {
  live: LiveStatusService;
  get(): Promise<{
    live: Awaited<ReturnType<LiveStatusService["get"]>>;
    components: Awaited<ReturnType<ComponentsService["list"]>>;
    activeIncidents: Awaited<ReturnType<IncidentsService["list"]>>;
    maintenance: Awaited<ReturnType<MaintenanceService["list"]>>;
  }>;
  /** First run: add the groups and components the owner kept, skipping any a group (or the ungrouped list) already
   * holds by name, then store completion. Groups that share a name stay separate groups. */
  finishFirstRun(attempt: string, operatorId: string | null, layout: Pick<InstallerLayout, "components" | "company"> & Partial<Pick<InstallerLayout, "groups">>): Promise<void>;
}

export function createOverviewService(
  componentsService: ComponentsService,
  incidentsService: IncidentsService,
  maintenanceService: MaintenanceService,
  live: LiveStatusService,
  confirmPublication: () => Promise<void>,
): OverviewService {
  return {
    live,
    async get() {
      const [components, incidents, maintenance, status] = await Promise.all([
        componentsService.list(),
        incidentsService.list(),
        maintenanceService.list(),
        live.get(),
      ]);
      return {
        live: status,
        components,
        activeIncidents: incidents.filter((incident) => incident.lifecycle !== "Resolved"),
        maintenance,
      };
    },
    async finishFirstRun(attempt, operatorId, layout) {
      // The previous publisher may have finished before this retry took the lease.
      if (await live.firstRunComplete()) return;
      const [existing, groups] = await Promise.all([componentsService.list(), componentsService.listGroups()]);
      const key = (groupId: string | null, name: string) => `${groupId ?? ""}\n${name.trim().toLowerCase()}`;
      const taken = new Set(existing
        .filter(component => operatorId !== null || (!component.internal && !component.onlyShowIfDegraded))
        .map(component => key(component.groupId, component.name)));
      let displayOrder = existing.length, groupOrder = Math.max(-1, ...groups.map((group) => group.displayOrder)) + 1;
      const add = async (names: string[], groupId: string | null, groupName?: string) => {
        for (const name of names.map((value) => value.trim()).filter(Boolean)) {
          if (taken.has(key(groupId, name))) continue;
          taken.add(key(groupId, name));
          try {
            await componentsService.create({ groupId, name, description: groupId === null ? layout.company?.descriptions[name] ?? "" : "", internal: false, displayOrder: displayOrder++, note: "" }, operatorId);
          } catch (cause) {
            throw new Error(`Could not publish “${name}”${groupName ? ` in “${groupName}”` : ""}.`, { cause });
          }
        }
      };
      const named = groups.map(({ id, name }) => ({ id, name }));
      const claimed = new Set<string>();
      for (const group of layout.groups ?? []) {
        if (!group.components.some((name) => name.trim())) continue;
        // A group of that name an import brought takes the rest of its components, once: another group of the same
        // name is a group of its own, never the same one.
        let target = named.find((candidate) => !claimed.has(candidate.id) && candidate.name.trim().toLowerCase() === group.name.trim().toLowerCase());
        if (!target) { target = await componentsService.createGroup({ name: group.name.trim(), displayOrder: groupOrder++ }); named.push(target); }
        claimed.add(target.id);
        await add(group.components, target.id, target.name);
      }
      await add(layout.components, null);
      // A failed attempt can leave a component stored while the public
      // snapshot still shows the preceding revision. Retry that publication
      // before confirming first run, even if there were no new rows to add.
      await confirmPublication();
      await live.completeFirstRun(attempt, operatorId === null ? "installer" : "complete");
    },
  };
}
