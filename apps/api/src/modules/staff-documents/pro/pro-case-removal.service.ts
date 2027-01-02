import type { ProCaseResponse } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { CompanyActor } from '../company-actor.js';
import { companyDocuments } from '../company-document.schema.js';
import { personDocuments } from '../person.schema.js';
import { notFound, proCaseStateInvalid } from '../staff-documents.errors.js';
import { ProCaseLog } from './pro-case-log.js';
import { ProCaseNotices } from './pro-case-notices.js';
import { isLive } from './pro-case-rules.js';
import { caseResponse, namedBy } from './pro-case.reads.js';
import { proCaseItems, proCases } from './pro-case.schema.js';
import { ProCaseService } from './pro-case.service.js';

type Item = typeof proCaseItems.$inferSelect;

/**
 * HR takes a paper off a live case, with a reason. The case then no longer asks for its renewal,
 * and the PRO's reach of the paper, and of a renewal of it, ends. Allowed for a company that left,
 * as cancelling is: it only takes access away.
 */
@Injectable()
export class ProCaseRemovalService {
  constructor(
    @Inject(ProCaseService) private readonly cases: ProCaseService,
    @Inject(ProCaseLog) private readonly log: ProCaseLog,
    @Inject(ProCaseNotices) private readonly notices: ProCaseNotices,
  ) {}

  async removeIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
    expected: number,
    reason: string,
  ): Promise<ProCaseResponse> {
    const before = await this.cases.find(tx, actor, caseId, true);
    assertRowVersionMatches(expected, before.rowVersion);
    if (!isLive(before.status)) throw proCaseStateInvalid();
    const items = await tx.select().from(proCaseItems).where(namedBy(caseId));
    const item = items.find((each) => each.id === itemId);
    if (item === undefined) throw notFound();
    // A case that names nothing is cancelled instead; a renewal leaves with its paper only.
    const subjects = items.filter((each) => each.itemRole === 'subject');
    if (item.itemRole !== 'subject' || subjects.length === 1) throw proCaseStateInvalid();
    await tx
      .update(proCaseItems)
      .set({ removedAt: sql`now()`, removedBy: actor.userId })
      .where(inArray(proCaseItems.id, [item.id, ...(await this.renewalsOf(tx, item))]));
    const [after] = await tx
      .update(proCases)
      .set({
        updatedAt: sql`now()`,
        updatedBy: actor.userId,
        rowVersion: before.rowVersion + 1,
      })
      .where(eq(proCases.id, caseId))
      .returning();
    if (after === undefined) throw notFound();
    const type = await this.typeOf(tx, item);
    const lineId = await this.log.changed(tx, actor, after, 'paper_removed', reason, type);
    await this.notices.tell(tx, actor, 'paper_removed', { caseId, lineId });
    return caseResponse(tx, after);
  }

  private async typeOf(tx: TenantTransaction, item: Item): Promise<string> {
    const table = item.personDocumentId === null ? companyDocuments : personDocuments;
    const [paper] = await tx
      .select({ documentTypeId: table.documentTypeId })
      .from(table)
      .where(eq(table.id, item.personDocumentId ?? item.companyDocumentId ?? item.id));
    if (paper === undefined) throw new Error('An item of a case names no paper.');
    return paper.documentTypeId;
  }

  /** The items of the case that renew the paper of this one. */
  private async renewalsOf(tx: TenantTransaction, item: Item): Promise<string[]> {
    const ofPeople = tx
      .select({ id: personDocuments.id })
      .from(personDocuments)
      .where(eq(personDocuments.supersedesId, item.personDocumentId ?? item.id));
    const ofCompany = tx
      .select({ id: companyDocuments.id })
      .from(companyDocuments)
      .where(eq(companyDocuments.supersedesId, item.companyDocumentId ?? item.id));
    const found = await tx
      .select({ id: proCaseItems.id })
      .from(proCaseItems)
      .where(
        and(
          namedBy(item.caseId),
          or(
            inArray(proCaseItems.personDocumentId, ofPeople),
            inArray(proCaseItems.companyDocumentId, ofCompany),
          ),
        ),
      );
    return found.map((each) => each.id);
  }
}
