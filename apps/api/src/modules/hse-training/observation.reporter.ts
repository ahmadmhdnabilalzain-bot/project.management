import { randomUUID } from 'node:crypto';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { RecordGrantService } from '../../platform/grants/index.js';
import type { ObservationRow } from './observation.reading.js';
import { observationReporters } from './observation.schema.js';
import { requireDeployed } from './training.shared.js';
import { REPORTER_RECORD_TYPE } from './vocabulary.js';

/** Keeps the labourer a foreman reported for, readable by the raising company alone. */
export async function addReporter(
  tx: TenantTransaction,
  grants: Pick<RecordGrantService, 'grant'>,
  principal: RequestPrincipal,
  {
    observation,
    workerId,
    on,
  }: { readonly observation: ObservationRow; readonly workerId: string; readonly on: string },
): Promise<void> {
  const deployed = await requireDeployed(tx, observation.projectId, on, [workerId]);
  const id = randomUUID();
  // No RETURNING: the row is not readable before its originator grant.
  await tx.insert(observationReporters).values({
    id,
    tenantId: observation.tenantId,
    projectId: observation.projectId,
    ownerOrgId: principal.orgId,
    observationId: observation.id,
    workerId,
    employerOrgId: deployed.get(workerId)?.employerOrgId ?? principal.orgId,
  });
  await grants.grant(tx, principal, {
    recordType: REPORTER_RECORD_TYPE,
    recordId: id,
    orgId: principal.orgId,
    grantRole: 'originator',
  });
}
