/**
 * The next revision of a returned one: its sections, items and working prices are copied, and each
 * item keeps its lineage so that the two revisions can be compared.
 */
import { randomUUID } from 'node:crypto';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BoqAccess, BoqCaller } from '../boq.access.js';
import { type BoqAudit, noteBill } from '../boq.audit.js';
import { boqForbidden, boqRevisionNotReturned } from '../boq.errors.js';
import * as bills from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import * as review from './boq-review.repository.js';
import { copyBuildUps } from '../rates/rates.repository.js';

export class BoqRevisionService {
  constructor(
    private readonly bills: BoqService,
    private readonly access: Pick<BoqAccess, 'require'>,
    private readonly audit: BoqAudit,
  ) {}

  async open(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<void> {
    const { bill, revision: returned } = await this.bills.read(tx, caller, billId, 'boq:view', {
      lock: true,
    });
    await this.access.require(tx, caller, 'boq:edit');
    if (bill.ownerOrgId !== caller.principal.orgId) throw boqForbidden();
    if (returned.status !== 'returned') throw boqRevisionNotReturned();
    const { tenantId, projectId } = returned;
    const scope = { tenantId, projectId, billId, revisionId: randomUUID() };
    await bills.insertRevision(tx, {
      id: scope.revisionId,
      tenantId,
      projectId,
      billId,
      revisionNo: returned.revisionNo + 1,
    });

    const sections = await bills.sectionsOf(tx, returned.id);
    const sectionId = new Map(sections.map((section) => [section.id, randomUUID()]));
    const moved = (id: string | null) => (id === null ? null : (sectionId.get(id) ?? null));
    await bills.insertSections(
      tx,
      sections.map((section) => ({
        ...section,
        ...scope,
        id: moved(section.id) ?? section.id,
        parentId: moved(section.parentId),
      })),
    );
    const items = await bills.allItems(tx, returned.id);
    const itemId = new Map(items.map((item) => [item.id, randomUUID()]));
    await bills.insertItems(
      tx,
      items.map(({ rowVersion: _, ...item }) => ({
        ...item,
        ...scope,
        id: itemId.get(item.id) ?? item.id,
        sectionId: moved(item.sectionId),
      })),
    );
    await review.copyPrices(tx, itemId);
    await copyBuildUps(tx, itemId);
    await noteBill(this.audit, tx, caller, 'boq.revision_opened', billId, {
      revisionId: scope.revisionId,
    });
  }
}
