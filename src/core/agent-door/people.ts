import { operatorAuthPeople, type PeopleAdapter } from '../../../modules/agent-door/index.ts';
import type { createApp } from '../app/server.ts';
import type { AppBindings } from '../app/types.ts';
import { createOperatorRolesRepository } from '../features/operators/roles.repository.ts';
import { businessTrust } from '../platform/auth/claim.ts';

export function lampAgentPeople(bindings: AppBindings, services: ReturnType<typeof createApp>['services']): PeopleAdapter {
  const people = operatorAuthPeople({
    db: bindings.DB, session: request => services.auth().getSession(request),
    provenNow: request => services.auth().provenWhereMailReaches!(request),
    // An owner linked to a Business always has a way to show who they are: Open Lamp from there. Without a link there is none.
    ...(businessTrust(bindings) ? { provesPerson: (request: Request) => services.auth().provesPerson!(request) } : {}),
  });
  const roles = createOperatorRolesRepository(bindings.DB);
  const withNativeRole = async (person: Awaited<ReturnType<PeopleAdapter['person']>>) => {
    if (!person?.active) return null;
    const role = await roles.role(person.id);
    return role ? { ...person, role } : null;
  };
  return {
    ...people,
    person: async id => withNativeRole(await people.person(id)),
    sponsor: async claims => withNativeRole(await people.sponsor(claims)),
    session: async request => withNativeRole(await people.session(request)),
  };
}
