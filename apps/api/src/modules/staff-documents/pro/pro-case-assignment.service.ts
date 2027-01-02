import type { ProCaseResponse, ProList } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type CompanyActor, companyScope } from '../company-actor.js';
import { notFound, proCaseStateInvalid, proRoleRequired } from '../staff-documents.errors.js';
import { ProCaseLog } from './pro-case-log.js';
import { ProCaseNotices } from './pro-case-notices.js';
import { isLive } from './pro-case-rules.js';
import { caseResponse } from './pro-case.reads.js';
import { proCases } from './pro-case.schema.js';
import { ProCaseService } from './pro-case.service.js';
import { activePros } from './pro-pool.js';

/** Who works a case (design 6.3): HR hands it to a PRO, or back to the pool. */
@Injectable()
export class ProCaseAssignmentService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProCaseService) private readonly cases: ProCaseService,
    @Inject(ProCaseLog) private readonly log: ProCaseLog,
    @Inject(ProCaseNotices) private readonly notices: ProCaseNotices,
  ) {}

  async pros(actor: CompanyActor): Promise<ProList> {
    return this.database.withScope(companyScope(actor), async (tx) => ({
      data: await activePros(tx, actor.orgId),
    }));
  }

  /** The case need not be the old PRO's to give up: they may have left the company. */
  async assignIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    proUserId: string | null,
    expected: number,
  ): Promise<ProCaseResponse> {
    const before = await this.cases.find(tx, actor, caseId, true);
    assertRowVersionMatches(expected, before.rowVersion);
    if (!isLive(before.status)) throw proCaseStateInvalid();
    if (proUserId !== null && (await activePros(tx, actor.orgId, proUserId)).length === 0) {
      throw proRoleRequired();
    }
    const [after] = await tx
      .update(proCases)
      .set({
        assignedPro: proUserId,
        updatedAt: sql`now()`,
        updatedBy: actor.userId,
        rowVersion: before.rowVersion + 1,
      })
      .where(eq(proCases.id, caseId))
      .returning();
    if (after === undefined) throw notFound();
    const lineId = await this.log.changed(tx, actor, after, 'assigned');
    await this.notices.tell(tx, actor, 'assigned', { caseId, lineId });
    return caseResponse(tx, after);
  }
}
