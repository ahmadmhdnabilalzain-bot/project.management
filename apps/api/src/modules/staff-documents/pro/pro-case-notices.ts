import { complianceProCaseChangedV1 } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '../../../platform/events/outbox.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { CompanyActor } from '../company-actor.js';

export type ProCaseChange = (typeof complianceProCaseChangedV1.payload)['_output']['change'];

/** Puts a change somebody waits for on the outbox, in the transaction of the change. */
@Injectable()
export class ProCaseNotices {
  constructor(@Inject(Outbox) private readonly outbox: Outbox) {}

  async tell(
    tx: TenantTransaction,
    actor: CompanyActor,
    change: ProCaseChange,
    { caseId, lineId }: { readonly caseId: string; readonly lineId: string },
  ): Promise<void> {
    await this.outbox.emit(tx, complianceProCaseChangedV1, {
      aggregateId: lineId,
      aggregateVersion: 1,
      projectId: null,
      actor: { type: 'user', id: actor.userId },
      payload: { owner_org_id: actor.orgId, case_id: caseId, change },
    });
  }
}
