import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { organisations } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ListPeopleQuery, RosterEntry, RosterPerson, Trade } from './roster.contract.js';
import { projectPeople, trades, workers } from './roster.schema.js';

/**
 * SQL of the roster. Row security limits every statement to the scope's holder; the project is
 * filtered here as well.
 */

const entryColumns = {
  id: projectPeople.id,
  projectId: projectPeople.projectId,
  workerId: projectPeople.workerId,
  employerOrganisationId: projectPeople.employerOrgId,
  tradeCode: trades.code,
  status: projectPeople.status,
  fromDate: projectPeople.fromDate,
  toDate: projectPeople.toDate,
  rowVersion: projectPeople.rowVersion,
};

export type AssignmentValues = typeof projectPeople.$inferInsert;
/** The columns a change may name; an absent one is left as it is. */
export type AssignmentChanges = {
  [Column in 'tradeId' | 'fromDate' | 'toDate' | 'status']?: AssignmentValues[Column] | undefined;
};

export interface HeadcountNames {
  readonly companies: ReadonlyMap<string, { nameEn: string; nameAr: string | null }>;
  readonly trades: ReadonlyMap<string, { nameEn: string; nameAr: string }>;
}

export interface HeadcountRow {
  readonly rowKind: 'trade' | 'others' | 'incomplete';
  readonly organisationId: string | null;
  readonly tradeCode: string | null;
  readonly deployed: number;
}

export class RosterRepository {
  /** Trades in use, by code. A tenant's list: no project or party limits it. */
  async listTrades(
    tx: TenantTransaction,
    { limit, after }: { limit: number; after?: string },
  ): Promise<Trade[]> {
    return tx
      .select({ code: trades.code, nameEn: trades.nameEn, nameAr: trades.nameAr })
      .from(trades)
      .where(
        and(eq(trades.status, 'active'), after === undefined ? undefined : gt(trades.code, after)),
      )
      .orderBy(asc(trades.code))
      .limit(limit);
  }

  /** Counts only, across holders, under the small-count rule: the database function applies it. */
  async readHeadcount(tx: TenantTransaction): Promise<{ day: string; rows: HeadcountRow[] }> {
    const today = await tx.execute<{ day: string }>(
      sql`select to_char((now() at time zone 'Asia/Dubai')::date, 'YYYY-MM-DD') as day`,
    );
    const day = today.rows[0]?.day;
    if (day === undefined) throw new Error('The database returned no day.');
    const counts = await tx.execute<Record<keyof HeadcountRow, unknown>>(
      sql`select row_kind as "rowKind", organisation_id as "organisationId",
                 trade_code as "tradeCode", deployed
          from roster_deployed_headcount()
          order by organisation_id, trade_code nulls last`,
    );
    return { day, rows: counts.rows as unknown as HeadcountRow[] };
  }

  /**
   * What the published ids and codes are called. Only names of companies and trades: the scope
   * holds no party, so no named person can be read.
   */
  async readNames(
    tx: TenantTransaction,
    organisationIds: readonly string[],
    tradeCodes: readonly string[],
  ): Promise<HeadcountNames> {
    const companies = await tx
      .select({
        id: organisations.id,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(organisations)
      .where(inArray(organisations.id, [...organisationIds]));
    const named = await tx
      .select({ code: trades.code, nameEn: trades.nameEn, nameAr: trades.nameAr })
      .from(trades)
      .where(inArray(trades.code, [...tradeCodes]));
    return {
      companies: new Map(companies.map(({ id, ...name }) => [id, name])),
      trades: new Map(named.map(({ code, ...name }) => [code, name])),
    };
  }

  async listPeople(
    tx: TenantTransaction,
    projectId: string,
    {
      limit,
      status,
      employerOrganisationId,
      after,
    }: Omit<ListPeopleQuery, 'cursor'> & {
      after?: string;
    },
  ): Promise<RosterPerson[]> {
    const rows = await tx
      .select({ ...entryColumns, fullName: workers.fullName, workerStatus: workers.status })
      .from(projectPeople)
      .innerJoin(workers, eq(workers.id, projectPeople.workerId))
      .innerJoin(trades, eq(trades.id, projectPeople.tradeId))
      .where(
        and(
          eq(projectPeople.projectId, projectId),
          after === undefined ? undefined : gt(projectPeople.id, after),
          status === undefined ? undefined : eq(projectPeople.status, status),
          employerOrganisationId === undefined
            ? undefined
            : eq(projectPeople.employerOrgId, employerOrganisationId),
        ),
      )
      .orderBy(asc(projectPeople.id))
      .limit(limit);
    return rows as RosterPerson[];
  }

  async findEntry(
    tx: TenantTransaction,
    projectId: string,
    projectPersonId: string,
  ): Promise<RosterEntry | null> {
    const [row] = await tx
      .select(entryColumns)
      .from(projectPeople)
      .innerJoin(trades, eq(trades.id, projectPeople.tradeId))
      .where(and(eq(projectPeople.projectId, projectId), eq(projectPeople.id, projectPersonId)));
    return (row as RosterEntry | undefined) ?? null;
  }

  async findWorkerEmployer(tx: TenantTransaction, workerId: string): Promise<string | null> {
    const [row] = await tx
      .select({ employerOrgId: workers.employerOrgId })
      .from(workers)
      .where(eq(workers.id, workerId));
    return row?.employerOrgId ?? null;
  }

  /** A retired trade cannot be chosen. */
  async findTradeId(tx: TenantTransaction, code: string): Promise<string | null> {
    const [row] = await tx
      .select({ id: trades.id })
      .from(trades)
      .where(and(eq(trades.code, code), eq(trades.status, 'active')));
    return row?.id ?? null;
  }

  async insertWorker(tx: TenantTransaction, values: typeof workers.$inferInsert): Promise<string> {
    const [row] = await tx.insert(workers).values(values).returning({ id: workers.id });
    if (row === undefined) throw new Error('Insert of a worker returned no row.');
    return row.id;
  }

  async insertAssignment(tx: TenantTransaction, values: AssignmentValues): Promise<string> {
    const [row] = await tx.insert(projectPeople).values(values).returning({ id: projectPeople.id });
    if (row === undefined) throw new Error('Insert of an assignment returned no row.');
    return row.id;
  }

  /** False when the row is no longer at `rowVersion`. */
  async updateAssignment(
    tx: TenantTransaction,
    projectPersonId: string,
    rowVersion: number,
    changes: AssignmentChanges & { updatedBy: string },
  ): Promise<boolean> {
    const rows = await tx
      .update(projectPeople)
      .set({ ...changes, updatedAt: sql`now()`, rowVersion: rowVersion + 1 })
      .where(and(eq(projectPeople.id, projectPersonId), eq(projectPeople.rowVersion, rowVersion)))
      .returning({ id: projectPeople.id });
    return rows.length > 0;
  }
}
