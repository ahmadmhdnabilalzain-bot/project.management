import { Inject, Injectable } from '@nestjs/common';
import type { RevealReason } from '@pm/contracts';
import type { CompanyActor } from './company-actor.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { PrivateRecord } from '../attachments/private-files.js';
import { assertCompanyCurrent } from './company-currency.js';
import { CompanyDocumentService } from './company-document.service.js';
import { PersonDocumentRevealService } from './person-document-reveal.js';
import { PersonDocumentService } from './person-document.service.js';
import { stateInvalid } from './document-refusals.js';

export type ScanAction = 'view' | 'create' | 'edit';

/** One document, as the routes of its files see it: who may do what, and its record. */
export interface ScannedDocument {
  readonly record: PrivateRecord;
  /**
   * Refuses the caller exactly as the document's own routes do, and refuses a change to a
   * document that is no longer a draft or current.
   */
  readonly authorise: (tx: TenantTransaction, action: ScanAction) => Promise<void>;
  /** What handing out a link asks for and leaves behind, in the transaction that makes it. */
  readonly recordOpened: (tx: TenantTransaction, reason: RevealReason | undefined) => Promise<void>;
}

const requireCurrent = (state: string, action: ScanAction): void => {
  if (action !== 'view' && state !== 'draft' && state !== 'submitted')
    throw stateInvalid(undefined);
};

@Injectable()
export class ScanDocuments {
  constructor(
    @Inject(PersonDocumentService) private readonly people: PersonDocumentService,
    @Inject(PersonDocumentRevealService) private readonly reveals: PersonDocumentRevealService,
    @Inject(CompanyDocumentService) private readonly companies: CompanyDocumentService,
  ) {}

  ofPerson(actor: CompanyActor, personId: string, documentId: string): ScannedDocument {
    const find = (tx: TenantTransaction, action: ScanAction) =>
      this.people.authorise(tx, actor, personId, documentId, action);
    return {
      record: { recordType: 'person_document', recordId: documentId },
      authorise: async (tx, action) => {
        const { row } = await find(tx, action);
        requireCurrent(row.state, action);
        if (action !== 'view') await this.people.assertPersonCurrent(tx, actor, personId);
      },
      // The route asked for the identity permission; the document was judged just before.
      recordOpened: async (tx, reason) => {
        if (reason === undefined) throw new Error('The route requires a reason.');
        await this.reveals.recordScanOpened(tx, actor, { personId, documentId }, reason);
      },
    };
  }

  ofCompany(actor: CompanyActor, documentId: string): ScannedDocument {
    return {
      record: { recordType: 'company_document', recordId: documentId },
      authorise: async (tx, action) => {
        const { row } = await this.companies.find(tx, documentId);
        requireCurrent(row.state, action);
        if (action !== 'view') await assertCompanyCurrent(tx, actor, row.companyOrgId);
      },
      recordOpened: (tx) => this.companies.recordScanOpened(tx, actor, documentId),
    };
  }
}
