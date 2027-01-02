import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, gt } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { decodeAccountCursor, encodeAccountCursor } from './account-cursor.js';
import { type BooksActor, booksScope } from './books-actor.js';
import type {
  AccountList,
  AccountResponse,
  CreateAccount,
  ListAccountsQuery,
  PatchAccount,
} from './books.contract.js';
import { accountCodeTaken, booksNotFound } from './books.errors.js';
import { companyBooks, ledgerAccounts } from './books.schema.js';

type Row = typeof ledgerAccounts.$inferSelect;

const responseOf = (row: Row): AccountResponse => ({
  id: row.id,
  code: row.code,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  type: row.type as AccountResponse['type'],
  control: row.control as AccountResponse['control'],
  requiresProject: row.requiresProject,
  closed: row.closed,
  rowVersion: row.rowVersion,
});

/** The chart of accounts. An account is closed, never removed. */
@Injectable()
export class AccountService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(AccountService.name) private readonly logger: PinoLogger,
  ) {}

  async list(actor: BooksActor, query: ListAccountsQuery): Promise<AccountList> {
    const after = query.cursor === undefined ? undefined : decodeAccountCursor(query.cursor);
    const rows = await this.database.withScope(booksScope(actor), async (tx) => {
      await this.requireBooks(tx);
      return tx
        .select()
        .from(ledgerAccounts)
        .where(after === undefined ? undefined : gt(ledgerAccounts.code, after))
        .orderBy(asc(ledgerAccounts.code))
        .limit(query.limit + 1);
    });
    const data = rows.slice(0, query.limit);
    const last = data.at(-1);
    const nextCursor =
      rows.length > query.limit && last !== undefined ? encodeAccountCursor(last.code) : null;
    return { data: data.map(responseOf), page: { limit: query.limit, nextCursor } };
  }

  async createIn(
    tx: TenantTransaction,
    actor: BooksActor,
    input: CreateAccount,
  ): Promise<AccountResponse> {
    await this.requireBooks(tx);
    let row: Row | undefined;
    try {
      [row] = await tx
        .insert(ledgerAccounts)
        .values({
          ...input,
          tenantId: actor.tenantId,
          ownerOrgId: actor.orgId,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, 'ledger_account_code_unique')) throw accountCodeTaken(error);
      throw error;
    }
    if (row === undefined) throw new Error('An insert returned no account row.');
    await this.record(tx, actor, 'ledger_account.created', row);
    return responseOf(row);
  }

  async update(
    actor: BooksActor,
    accountId: string,
    expected: number,
    patch: PatchAccount,
  ): Promise<AccountResponse> {
    return this.database.withScope(booksScope(actor), async (tx) => {
      const [before] = await tx
        .select()
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.id, accountId))
        .for('update');
      if (before === undefined) throw booksNotFound();
      assertRowVersionMatches(expected, before.rowVersion);
      const [row] = await tx
        .update(ledgerAccounts)
        .set({
          ...patch,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          rowVersion: before.rowVersion + 1,
        })
        .where(eq(ledgerAccounts.id, accountId))
        .returning();
      if (row === undefined) throw new Error('An update returned no account row.');
      await this.record(tx, actor, 'ledger_account.changed', row);
      return responseOf(row);
    });
  }

  /** A chart exists only once the books are open; before that there is nothing at these paths. */
  private async requireBooks(tx: TenantTransaction): Promise<void> {
    const [books] = await tx.select({ owner: companyBooks.ownerOrgId }).from(companyBooks);
    if (books === undefined) throw booksNotFound();
  }

  /** Ids and versions only: no code, name or amount leaves the module (AC-5). */
  private async record(
    tx: TenantTransaction,
    actor: BooksActor,
    action: string,
    row: Row,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'ledger_account',
      recordId: row.id,
      after: { rowVersion: row.rowVersion, closed: row.closed ? 'yes' : 'no' },
    });
    this.logger.info({ accountId: row.id, action }, 'Chart account written');
  }
}
