import type { ProCaseItemResponse, ProCompanyRenewal, ProPersonRenewal } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type CompanyActor, companyScope } from '../company-actor.js';
import { assertCompanyCurrent } from '../company-currency.js';
import { companyDocuments } from '../company-document.schema.js';
import { CompanyDocumentService } from '../company-document.service.js';
import { answeringRefusals, stateInvalid } from '../document-refusals.js';
import { PersonDocumentRevealService } from '../person-document-reveal.js';
import { PersonDocumentService } from '../person-document.service.js';
import { personDocuments } from '../person.schema.js';
import type { ScannedDocument, ScanAction } from '../scan-documents.js';
import { notFound, proCaseStateInvalid, typeNotApplicable } from '../staff-documents.errors.js';
import { ProCaseLog } from './pro-case-log.js';
import { ProCaseNotices } from './pro-case-notices.js';
import { isLive } from './pro-case-rules.js';
import { itemsOf, type ProCaseRow } from './pro-case.reads.js';
import { proCaseItems } from './pro-case.schema.js';
import { ProCaseService } from './pro-case.service.js';

type Item = typeof proCaseItems.$inferSelect;

interface CaseItem {
  readonly theCase: ProCaseRow;
  readonly item: Item;
}

/**
 * The papers of a case as its PRO reaches them (design 6.4, "A10"): the live case is the only
 * permission on a document, and it ends when the case closes. Anything else is not there.
 */
@Injectable()
export class ProCasePapersService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(ProCaseService) private readonly cases: ProCaseService,
    @Inject(PersonDocumentService) private readonly personDocuments: PersonDocumentService,
    @Inject(CompanyDocumentService) private readonly companyDocuments: CompanyDocumentService,
    @Inject(PersonDocumentRevealService) private readonly reveals: PersonDocumentRevealService,
    @Inject(ProCaseLog) private readonly log: ProCaseLog,
    @Inject(ProCaseNotices) private readonly notices: ProCaseNotices,
  ) {}

  /** The files of one paper the case names: read any, change only a renewal still in draft. */
  async ofItem(actor: CompanyActor, caseId: string, itemId: string): Promise<ScannedDocument> {
    // Which record the item names never changes; who may reach it is asked again by each action.
    const record = await answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        const { item } = await this.find(tx, actor, caseId, itemId);
        return item;
      }),
    );
    const personId = async (tx: TenantTransaction, documentId: string) => {
      const paper = await this.personPaper(tx, documentId);
      return paper.personId;
    };
    return {
      record:
        record.personDocumentId === null
          ? { recordType: 'company_document', recordId: record.companyDocumentId ?? '' }
          : { recordType: 'person_document', recordId: record.personDocumentId },
      authorise: async (tx, action) => {
        await this.authoriseFile(tx, actor, caseId, itemId, action);
      },
      // Opening a scan shows the number: the hourly limit and audit line of a reveal.
      recordOpened: async (tx) => {
        if (record.personDocumentId === null) {
          await this.companyDocuments.recordScanOpened(tx, actor, record.companyDocumentId ?? '');
        } else {
          await this.reveals.recordScanOpened(
            tx,
            actor,
            {
              personId: await personId(tx, record.personDocumentId),
              documentId: record.personDocumentId,
            },
            'renewal_filing',
          );
        }
        const theCase = await this.cases.find(tx, actor, caseId);
        await this.log.seen(tx, actor, theCase, 'pro_case.file_opened');
      },
    };
  }

  /** The item of a live case the caller reaches. The route reads it to know which record it is. */
  async find(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
    lock = false,
  ): Promise<CaseItem> {
    const theCase = await this.cases.find(tx, actor, caseId, lock);
    if (!isLive(theCase.status)) throw notFound();
    const [item] = await tx
      .select()
      .from(proCaseItems)
      .where(and(eq(proCaseItems.caseId, caseId), eq(proCaseItems.id, itemId)));
    if (item === undefined) throw notFound();
    return { theCase, item };
  }

  async renewPersonIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
    input: ProPersonRenewal,
  ): Promise<ProCaseItemResponse> {
    const { theCase, item } = await this.subjectToRenew(tx, actor, caseId, itemId);
    if (item.personDocumentId === null) throw typeNotApplicable('This paper is a company’s.');
    const source = await this.personPaper(tx, item.personDocumentId);
    await this.requireNoDraftRenewal(tx, personDocuments, source);
    const draftId = await this.personDocuments.draftRenewalIn(tx, actor, source, input);
    return this.joinCase(tx, actor, theCase, { personDocumentId: draftId });
  }

  async renewCompanyIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
    input: ProCompanyRenewal,
  ): Promise<ProCaseItemResponse> {
    const { theCase, item } = await this.subjectToRenew(tx, actor, caseId, itemId);
    if (item.companyDocumentId === null) throw typeNotApplicable('This paper is a person’s.');
    const { row } = await this.companyDocuments.find(tx, item.companyDocumentId);
    await this.requireNoDraftRenewal(tx, companyDocuments, row);
    const draft = await this.companyDocuments.renewIn(tx, actor, row.id, input);
    return this.joinCase(tx, actor, theCase, { companyDocumentId: draft.id });
  }

  private async authoriseFile(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
    action: ScanAction,
  ): Promise<void> {
    const { theCase, item } = await this.find(tx, actor, caseId, itemId, action !== 'view');
    const table = item.personDocumentId === null ? companyDocuments : personDocuments;
    const [paper] = await tx
      .select({ state: table.state })
      .from(table)
      .where(
        and(
          eq(table.id, item.personDocumentId ?? item.companyDocumentId ?? ''),
          isNull(table.deletedAt),
        ),
      );
    if (paper === undefined) throw notFound();
    if (action === 'view') return;
    this.requireWorking(actor, theCase);
    // A subject was submitted before it was shared, so only a renewal can still be a draft.
    if (paper.state !== 'draft') throw stateInvalid(undefined);
    await assertCompanyCurrent(tx, actor, theCase.companyOrgId);
  }

  /** Only whoever works the case writes to it: start it first. */
  private requireWorking(actor: CompanyActor, theCase: ProCaseRow): void {
    if (theCase.assignedPro !== actor.userId) throw proCaseStateInvalid();
  }

  private async subjectToRenew(
    tx: TenantTransaction,
    actor: CompanyActor,
    caseId: string,
    itemId: string,
  ): Promise<CaseItem> {
    const found = await this.find(tx, actor, caseId, itemId, true);
    this.requireWorking(actor, found.theCase);
    if (found.item.itemRole !== 'subject') throw stateInvalid(undefined);
    await assertCompanyCurrent(tx, actor, found.theCase.companyOrgId);
    return found;
  }

  private async personPaper(tx: TenantTransaction, documentId: string) {
    const [row] = await tx
      .select()
      .from(personDocuments)
      .where(and(eq(personDocuments.id, documentId), isNull(personDocuments.deletedAt)));
    if (row === undefined) throw notFound();
    return row;
  }

  /** A renewal replaces a current paper, and one draft of it is enough. */
  private async requireNoDraftRenewal(
    tx: TenantTransaction,
    table: typeof personDocuments | typeof companyDocuments,
    source: { readonly id: string; readonly state: string },
  ): Promise<void> {
    if (source.state !== 'submitted') throw stateInvalid(undefined);
    const [draft] = await tx
      .select({ id: table.id })
      .from(table)
      .where(
        and(eq(table.supersedesId, source.id), eq(table.state, 'draft'), isNull(table.deletedAt)),
      );
    if (draft !== undefined) throw stateInvalid(undefined);
  }

  private async joinCase(
    tx: TenantTransaction,
    actor: CompanyActor,
    theCase: ProCaseRow,
    paper: { personDocumentId: string } | { companyDocumentId: string },
  ): Promise<ProCaseItemResponse> {
    const [added] = await tx
      .insert(proCaseItems)
      .values({
        tenantId: actor.tenantId,
        ownerOrgId: actor.orgId,
        caseId: theCase.id,
        itemRole: 'renewal',
        addedBy: actor.userId,
        ...paper,
      })
      .returning({ id: proCaseItems.id });
    const lineId = await this.log.changed(tx, actor, theCase, 'renewal_added');
    await this.notices.tell(tx, actor, 'renewal_ready', { caseId: theCase.id, lineId });
    const response = (await itemsOf(tx, theCase.id)).find((item) => item.id === added?.id);
    if (response === undefined) throw new Error('A renewal just added is not on its case.');
    return response;
  }
}
