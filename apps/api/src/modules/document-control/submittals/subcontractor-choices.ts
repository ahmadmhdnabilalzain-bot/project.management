import type { SubmittalSubcontractorList } from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import { appointedSubcontractors } from '../appointed-subcontractors.js';
import type { SubmittalCaller } from './submittal.model.js';

/** What the draft form offers in its subcontractor field: the caller's own appointments. */
export class SubcontractorChoices {
  constructor(private readonly database: Database) {}

  async list(
    caller: Pick<SubmittalCaller, 'tenantId' | 'orgId'>,
    projectId: string,
  ): Promise<SubmittalSubcontractorList> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    const data = await this.database.withScope(scope, (tx) =>
      appointedSubcontractors(tx, projectId, caller.orgId),
    );
    return { data: [...data] };
  }
}
