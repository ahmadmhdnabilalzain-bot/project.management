import { and, asc, eq, gt, isNotNull, isNull, lte, ne, notExists, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { organisations } from '../../../platform/database/schema/organisations.js';
import { companyDocuments } from '../company-document.schema.js';
import { isCurrentCompany } from '../company-currency.js';
import { companyExpiryDate } from '../company-expiry-date.js';
import { personDocuments, personRecords } from '../person.schema.js';
import { proCaseItems, proCases } from '../pro/pro-case.schema.js';
import { complianceSettings, documentTypes } from '../staff-documents.schema.js';
import type { DocumentKind } from './expiry-notice.schema.js';
import { expiryNotices } from './expiry-notice.schema.js';

/** A current document of the company in scope whose date is near or past. */
export interface DueDocument {
  readonly documentKind: DocumentKind;
  readonly documentId: string;
  readonly dueOn: string;
  /** The type's own warning days; empty means the tenant's. */
  readonly offsetsDays: readonly number[];
}

export interface NewNotice {
  readonly tenantId: string;
  readonly ownerOrgId: string;
  readonly documentKind: DocumentKind;
  readonly documentId: string;
  readonly dueOn: string;
  readonly step: number;
}

export type StoredNotice = Pick<NewNotice, 'documentKind' | 'documentId' | 'step'> & {
  readonly id: string;
};

/** Rows of one insert: well under the parameter limit of one statement. */
const INSERT_ROWS = 1000;

/**
 * False once the PRO has completed the cancellation of a paper: it is no longer wanted, so its
 * date is nobody's concern. Asking for the cancellation, or giving it up, changes nothing.
 */
const notCancelled = (
  tx: TenantTransaction,
  itemPaper: typeof proCaseItems.personDocumentId | typeof proCaseItems.companyDocumentId,
  paperId: typeof personDocuments.id | typeof companyDocuments.id,
) =>
  notExists(
    tx
      .select({ id: proCaseItems.id })
      .from(proCaseItems)
      .innerJoin(proCases, eq(proCases.id, proCaseItems.caseId))
      .where(
        and(
          eq(itemPaper, paperId),
          eq(proCaseItems.itemRole, 'subject'),
          isNull(proCaseItems.removedAt),
          eq(proCases.requestedAction, 'cancel_document'),
          eq(proCases.status, 'completed'),
        ),
      ),
  );

export class ExpiryWarningRepository {
  /** The companies in the register, in id order, after the one a stopped run reached. */
  async companiesAfter(tx: TenantTransaction, after: string | undefined): Promise<string[]> {
    const rows = await tx
      .select({ id: organisations.id })
      .from(organisations)
      .where(
        and(
          isNull(organisations.deletedAt),
          after === undefined ? undefined : gt(organisations.id, after),
        ),
      )
      .orderBy(asc(organisations.id));
    return rows.map((row) => row.id);
  }

  /** The tenant's warning days, or `undefined` while it has never saved any. */
  async settings(
    tx: TenantTransaction,
  ): Promise<{ offsetsDays: number[]; expiredRepeatDays: number } | undefined> {
    const [row] = await tx
      .select({
        offsetsDays: complianceSettings.defaultAlertOffsetsDays,
        expiredRepeatDays: complianceSettings.expiredRepeatDays,
      })
      .from(complianceSettings);
    return row;
  }

  /**
   * The submitted documents of the company in scope that expire on or before `until`, expired ones
   * included. A renewed document is no longer `submitted`, and the papers of a person who has
   * left, or of a company no longer current for the holder, are not chased: nothing there can be
   * renewed. A trade licence takes its date from the company register.
   */
  async dueDocuments(
    tx: TenantTransaction,
    holderOrgId: string,
    until: string,
  ): Promise<DueDocument[]> {
    const personal = await tx
      .select({
        documentId: personDocuments.id,
        dueOn: personDocuments.expiryDate,
        offsetsDays: documentTypes.defaultAlertOffsetsDays,
      })
      .from(personDocuments)
      .innerJoin(documentTypes, eq(documentTypes.id, personDocuments.documentTypeId))
      .innerJoin(personRecords, eq(personRecords.id, personDocuments.personId))
      .where(
        and(
          eq(personDocuments.state, 'submitted'),
          isNull(personDocuments.deletedAt),
          ne(personRecords.status, 'offboarded'),
          isCurrentCompany(holderOrgId, sql`${personRecords.employerOrgId}`),
          isNotNull(personDocuments.expiryDate),
          lte(personDocuments.expiryDate, until),
          notCancelled(tx, proCaseItems.personDocumentId, personDocuments.id),
        ),
      );
    const expiry = companyExpiryDate;
    const own = await tx
      .select({
        documentId: companyDocuments.id,
        dueOn: sql<string>`(${expiry})::text`,
        offsetsDays: documentTypes.defaultAlertOffsetsDays,
      })
      .from(companyDocuments)
      .innerJoin(documentTypes, eq(documentTypes.id, companyDocuments.documentTypeId))
      .innerJoin(organisations, eq(organisations.id, companyDocuments.companyOrgId))
      .where(
        and(
          eq(companyDocuments.state, 'submitted'),
          isNull(companyDocuments.deletedAt),
          isCurrentCompany(holderOrgId, sql`${companyDocuments.companyOrgId}`),
          sql`(${expiry}) <= ${until}`,
          notCancelled(tx, proCaseItems.companyDocumentId, companyDocuments.id),
        ),
      );
    return [
      ...personal.map((row) => ({
        ...row,
        documentKind: 'person' as const,
        dueOn: row.dueOn ?? '',
      })),
      ...own.map((row) => ({ ...row, documentKind: 'company' as const })),
    ];
  }

  /**
   * Records that the company was asked to appoint someone this month. The id of the new row, or
   * `undefined` when it had been asked already.
   */
  async askToAppoint(
    tx: TenantTransaction,
    tenantId: string,
    ownerOrgId: string,
    month: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .insert(expiryNotices)
      .values({
        tenantId,
        ownerOrgId,
        documentKind: 'keeper',
        documentId: ownerOrgId,
        dueOn: month,
        step: 0,
      })
      .onConflictDoNothing()
      .returning({ id: expiryNotices.id });
    return row?.id;
  }

  /** Writes the notices that were not there before, and answers only those. */
  async addNew(tx: TenantTransaction, notices: readonly NewNotice[]): Promise<StoredNotice[]> {
    const added: StoredNotice[] = [];
    for (let from = 0; from < notices.length; from += INSERT_ROWS) {
      const rows = await tx
        .insert(expiryNotices)
        .values(notices.slice(from, from + INSERT_ROWS))
        .onConflictDoNothing()
        .returning({
          id: expiryNotices.id,
          documentKind: expiryNotices.documentKind,
          documentId: expiryNotices.documentId,
          step: expiryNotices.step,
        });
      added.push(...(rows as StoredNotice[]));
    }
    return added;
  }
}
