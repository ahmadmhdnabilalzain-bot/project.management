import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { FreeText, MoneyGuard } from '../../../platform/money-guard/index.js';
import type { TenderCaller, Tender } from '../tendering.model.js';
import type { TenderService } from '../tendering.service.js';
import { requireIssuedForTender } from './issued-documents.js';
import type { DraftDocument, NewBoqItem, NewCriterion } from './package.model.js';
import type { PackageRepository, TenderKey } from './package.repository.js';

export interface PackageServiceDependencies {
  readonly tenders: TenderService;
  readonly repository: PackageRepository;
  readonly moneyGuard: MoneyGuard;
}

/**
 * What a draft tender asks its bidders to price and how it will score them (design 4.4). The tender
 * service decides who may read or change the draft; every write moves the tender's version on
 * first, so two editors never interleave.
 */
export class PackageService {
  constructor(private readonly deps: PackageServiceDependencies) {}

  async criteria(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    await this.deps.tenders.get(tx, caller, tenderId);
    return this.deps.repository.criteria(tx, tenderId);
  }

  async replaceCriteria(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    { expectedRowVersion, criteria }: { expectedRowVersion: number; criteria: NewCriterion[] },
  ): Promise<Tender> {
    await this.deps.tenders.requireEditable(tx, caller, tenderId);
    this.checkText('criteria', criteria, ['labelEn', 'labelAr']);
    const tender = await this.moveOn(tx, caller, tenderId, expectedRowVersion, 'criteria');
    await this.deps.repository.replaceCriteria(tx, key(caller, tenderId), criteria);
    return tender;
  }

  async boqItems(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    filter: { after?: number | undefined; limit: number },
  ) {
    await this.deps.tenders.get(tx, caller, tenderId);
    const rows = await this.deps.repository.boqItems(tx, tenderId, filter);
    const items = rows.slice(0, filter.limit);
    return { items, next: rows.length > filter.limit ? (items.at(-1)?.position ?? null) : null };
  }

  async replaceBoqItems(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    { expectedRowVersion, items }: { expectedRowVersion: number; items: NewBoqItem[] },
  ): Promise<Tender> {
    await this.deps.tenders.requireEditable(tx, caller, tenderId);
    this.checkText('items', items, ['itemNo', 'section', 'descriptionEn', 'descriptionAr', 'uom']);
    const tender = await this.moveOn(tx, caller, tenderId, expectedRowVersion, 'boqItems');
    await this.deps.repository.replaceBoqItems(tx, key(caller, tenderId), items);
    return tender;
  }

  async documents(tx: TenantTransaction, caller: TenderCaller, tenderId: string) {
    await this.deps.tenders.get(tx, caller, tenderId);
    return this.deps.repository.documents(tx, tenderId);
  }

  async replaceDocuments(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    { expectedRowVersion, items }: { expectedRowVersion: number; items: DraftDocument[] },
  ): Promise<Tender> {
    await this.deps.tenders.requireEditable(tx, caller, tenderId);
    await requireIssuedForTender(
      tx,
      items.map((item) => item.drawingRevisionId),
    );
    const tender = await this.moveOn(tx, caller, tenderId, expectedRowVersion, 'documents');
    await this.deps.repository.replaceDocuments(tx, key(caller, tenderId), items);
    return tender;
  }

  private moveOn(
    tx: TenantTransaction,
    caller: TenderCaller,
    tenderId: string,
    expectedRowVersion: number,
    part: 'criteria' | 'boqItems' | 'documents',
  ): Promise<Tender> {
    return this.deps.tenders.write(tx, caller, tenderId, {
      expectedRowVersion,
      action: 'tender.package_changed',
      changedFields: [part],
    });
  }

  /** Every text of every row passes the money guard before anything is written. */
  private checkText<Row>(list: string, rows: readonly Row[], fields: (keyof Row & string)[]): void {
    rows.forEach((row, index) => {
      for (const field of fields) {
        this.deps.moneyGuard.check(`${list}.${String(index)}.${field}`, row[field] as FreeText);
      }
    });
  }
}

const key = ({ principal, projectId }: TenderCaller, tenderId: string): TenderKey => ({
  tenantId: principal.tenantId,
  projectId,
  tenderId,
});
