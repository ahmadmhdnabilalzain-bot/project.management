/** What a new incident report may name, for whoever may report one. */
import { INCIDENT_LIMITS, type IncidentChoices } from '@pm/contracts';
import { projectNodes } from '../../../platform/database/project-nodes.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { may } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import type { IncidentRepository } from './incident.repository.js';

export async function incidentChoices(
  tx: TenantTransaction,
  { principal, projectId }: Caller,
  repository: IncidentRepository,
): Promise<IncidentChoices> {
  const nodes = await projectNodes(tx, projectId);
  // Only places the caller's area reaches, judged as the write judges them.
  const mayReportAt = (locationPath: string) =>
    may(principal, projectId, 'incident:create', { ownerOrgId: principal.orgId, locationPath });
  const namable = (list: typeof nodes.locations) =>
    list.filter((one) => one.isNamable).slice(0, INCIDENT_LIMITS.choices);
  return {
    locations: namable(nodes.locations.filter((one) => mayReportAt(one.path))).map((x) => x.node),
    workPackages: namable(nodes.workPackages).map((one) => one.node),
    companies: await repository.companiesOf(tx, projectId),
  };
}
