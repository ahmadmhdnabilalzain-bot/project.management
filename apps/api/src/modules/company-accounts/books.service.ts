import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { Database } from '../../platform/database/database.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type BooksActor, booksScope } from './books-actor.js';
import type { BooksResponse, OpenBooks } from './books.contract.js';
import { booksAlreadyOpen, booksNotFound } from './books.errors.js';
import { companyBooks, ledgerAccounts } from './books.schema.js';
import { CONSTRUCTION_CHART } from './chart-template.js';

const responseOf = (row: typeof companyBooks.$inferSelect): BooksResponse => ({
  organisationId: row.ownerOrgId,
  firstMonth: row.firstMonth,
  yearStartMonth: row.yearStartMonth,
  openedAt: row.openedAt.toISOString(),
  rowVersion: row.rowVersion,
});

/** Opening and reading a company's books. Every statement runs in the company's own scope. */
@Injectable()
export class BooksService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(BooksService.name) private readonly logger: PinoLogger,
  ) {}

  async get(actor: BooksActor): Promise<BooksResponse> {
    const [row] = await this.database.withScope(booksScope(actor), (tx) =>
      tx.select().from(companyBooks),
    );
    if (row === undefined) throw booksNotFound();
    return responseOf(row);
  }

  /** The books and their starting chart, in one transaction. */
  async openIn(tx: TenantTransaction, actor: BooksActor, input: OpenBooks): Promise<BooksResponse> {
    const owner = { tenantId: actor.tenantId, ownerOrgId: actor.orgId };
    let row: typeof companyBooks.$inferSelect | undefined;
    try {
      [row] = await tx
        .insert(companyBooks)
        .values({ ...owner, ...input, openedBy: actor.userId })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, 'company_books_pkey')) throw booksAlreadyOpen(error);
      throw error;
    }
    if (row === undefined) throw new Error('An insert returned no books row.');
    await tx.insert(ledgerAccounts).values(
      CONSTRUCTION_CHART.map((account) => ({
        ...owner,
        ...account,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })),
    );
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'company_books.opened',
      recordType: 'company_books',
      recordId: actor.orgId,
      after: { firstMonth: row.firstMonth, yearStartMonth: row.yearStartMonth },
    });
    this.logger.info({ organisationId: actor.orgId }, 'Company books opened');
    return responseOf(row);
  }
}
