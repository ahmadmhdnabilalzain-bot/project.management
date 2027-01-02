/** What a new permit request may name, for whoever raises one. */
import { PTW_LIMITS, type PermitChoices } from '@pm/contracts';
import { projectNodes } from '../../../platform/database/project-nodes.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { expectedWorkers } from '../../roster/index.js';
import { may, mayAnywhere } from '../hse.access.js';
import { companyPeople } from './permit.people.js';
import type { Caller } from './permit.read.js';

export async function permitChoices(
  tx: TenantTransaction,
  { principal, projectId }: Caller,
  now: Date,
): Promise<PermitChoices> {
  const canCreate = mayAnywhere(principal, projectId, 'ptw:create');
  if (!canCreate) return { canCreate, locations: [], workPackages: [], people: [] };
  const nodes = await projectNodes(tx, projectId);
  // Only places the caller's area reaches, judged as the write judges them.
  const mayRaiseAt = (locationPath: string) =>
    may(principal, projectId, 'ptw:create', { ownerOrgId: principal.orgId, locationPath });
  const namable = (list: typeof nodes.locations) =>
    list.filter((one) => one.isNamable).slice(0, PTW_LIMITS.choices);
  const users = await companyPeople(tx, projectId, principal.orgId);
  // A worker's name is the roster's: only who may read the roster reads it here, by the rule of the
  // roster's own routes. Row security then gives the caller's own workers and nobody else's.
  const roster = { ownerOrgId: principal.orgId, locationPath: null };
  const workers = may(principal, projectId, 'worker:view', roster)
    ? await expectedWorkers(tx, projectId, dubaiDateOf(now))
    : [];
  const people = [
    ...users.map(({ userId, name }) => ({
      userId,
      workerId: null,
      name,
      employerOrgId: principal.orgId,
    })),
    ...workers.map(({ workerId, fullName, employerOrgId }) => ({
      userId: null,
      workerId,
      name: fullName,
      employerOrgId,
    })),
  ];
  return {
    canCreate,
    people: people.slice(0, PTW_LIMITS.choices),
    locations: namable(nodes.locations.filter((one) => mayRaiseAt(one.path))).map((x) => x.node),
    workPackages: namable(nodes.workPackages).map((one) => one.node),
  };
}
