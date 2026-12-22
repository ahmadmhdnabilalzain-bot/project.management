import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../audit/audit-writer.js';
import type { Database } from '../database/database.js';
import { participants, recordNumberingScheme } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { isCheckViolation } from '../database/pg-errors.js';
import {
  formatPattern,
  parseNumberPattern,
  SEQUENCE_SCOPES,
  scopeKeyOf,
  type SequenceScope,
} from './number-pattern.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import { readNumberingPlan } from './numbering-plan.js';
import type {
  PreviewQuery,
  SchemeResponse,
  SetSchemeRequest,
} from './numbering-scheme.contract.js';

export interface SchemeCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

type SchemeRow = typeof recordNumberingScheme.$inferSelect;

const FROZEN_CONSTRAINT = 'record_numbering_scheme_frozen';

const stale = (): NumberingError =>
  new NumberingError(
    NUMBERING_ERROR_REASONS.staleVersion,
    'The number pattern changed since you read it. Read it again and repeat.',
  );

/**
 * A project's number patterns (spec 02 section 4.2). Reading is open to whoever holds the route's
 * permission; changing and previewing are the main contractor's, because the permission is held by
 * document controllers of more than one party and a project has one register.
 */
export class NumberingSchemeService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
  ) {}

  async list(caller: SchemeCaller, projectId: string): Promise<SchemeResponse[]> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      const rows = await tx
        .select()
        .from(recordNumberingScheme)
        .where(eq(recordNumberingScheme.projectId, projectId))
        .orderBy(asc(recordNumberingScheme.series));
      const issued = await this.issuedSeries(tx, projectId);
      return rows.map((row) => toResponse(row, issued.has(row.series)));
    });
  }

  async get(caller: SchemeCaller, projectId: string, series: string): Promise<SchemeResponse> {
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      const plan = await readNumberingPlan(tx, projectId, series);
      const row = await this.find(tx, projectId, series);
      const isFrozen = (await this.issuedSeries(tx, projectId)).has(series);
      if (row !== undefined) return toResponse(row, isFrozen);
      return {
        series,
        pattern: plan.pattern,
        sequenceScope: plan.sequenceScope,
        isDefault: true,
        isFrozen,
        rowVersion: 0,
      };
    });
  }

  async set(
    caller: SchemeCaller,
    projectId: string,
    series: string,
    ifMatch: number,
    input: SetSchemeRequest,
  ): Promise<SchemeResponse> {
    const parsed = parseNumberPattern(input.pattern, input.sequenceScope);
    if (!parsed.ok) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.patternInvalid,
        `The number pattern is not valid: ${parsed.problem}.`,
      );
    }
    let stored: SchemeRow;
    try {
      stored = await this.database.withScope(
        { tenantId: caller.tenantId, projectId },
        async (tx) => {
          await this.assertMainContractor(tx, caller, projectId);
          await readNumberingPlan(tx, projectId, series);
          // Taken before the version is read, so two editors and the first issue queue here.
          await tx.execute(sql`select pm_numbering_lock(${projectId}, ${series})`);
          const before = await this.find(tx, projectId, series);
          if ((before?.rowVersion ?? 0) !== ifMatch) throw stale();
          const after = await this.write(tx, caller, projectId, series, input, before);
          await this.record(tx, caller, after, before);
          return after;
        },
      );
    } catch (error) {
      if (isCheckViolation(error, FROZEN_CONSTRAINT)) {
        throw new NumberingError(
          NUMBERING_ERROR_REASONS.schemeFrozen,
          'A number of this series has been issued, so its pattern can no longer change.',
          { cause: error },
        );
      }
      throw error;
    }
    this.logger.info({ projectId, series, rowVersion: stored.rowVersion }, 'Number pattern stored');
    return toResponse(stored, false);
  }

  /** The number the next allocation would return. Reads the counter; never moves it. */
  async preview(
    caller: SchemeCaller,
    projectId: string,
    series: string,
    query: PreviewQuery,
  ): Promise<string> {
    const { pattern, sequenceScope, ...values } = query;
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => {
      await this.assertMainContractor(tx, caller, projectId);
      const stored = await readNumberingPlan(tx, projectId, series);
      const plan =
        pattern === undefined && sequenceScope === undefined
          ? stored
          : await readNumberingPlan(tx, projectId, series, {
              pattern: pattern ?? stored.pattern,
              sequenceScope: sequenceScope ?? stored.sequenceScope,
            });
      const scopeKey = scopeKeyOf(plan.sequenceScope, values);
      const sequence =
        scopeKey === undefined ? 1 : await this.nextValue(tx, projectId, series, scopeKey);
      const next = formatPattern(plan.parts, {
        ...values,
        projectCode: plan.projectCode,
        year: plan.year,
        sequence,
      });
      if (scopeKey === undefined || next === undefined) {
        throw new NumberingError(
          NUMBERING_ERROR_REASONS.valueMissing,
          'The number pattern needs a code that was not supplied.',
        );
      }
      return next;
    });
  }

  private async assertMainContractor(
    tx: TenantTransaction,
    caller: SchemeCaller,
    projectId: string,
  ): Promise<void> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, caller.orgId),
          eq(participants.partyType, 'contractor'),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      )
      .limit(1);
    if (rows.length === 0) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.notMainContractor,
        'Only the main contractor of the project manages its number patterns.',
      );
    }
  }

  private async find(
    tx: TenantTransaction,
    projectId: string,
    series: string,
  ): Promise<SchemeRow | undefined> {
    const [row] = await tx
      .select()
      .from(recordNumberingScheme)
      .where(
        and(
          eq(recordNumberingScheme.projectId, projectId),
          eq(recordNumberingScheme.series, series),
        ),
      );
    return row;
  }

  private async write(
    tx: TenantTransaction,
    caller: SchemeCaller,
    projectId: string,
    series: string,
    input: SetSchemeRequest,
    before: SchemeRow | undefined,
  ): Promise<SchemeRow> {
    const change = {
      pattern: input.pattern,
      sequenceScope: input.sequenceScope,
      updatedBy: caller.userId,
    };
    const rows =
      before === undefined
        ? await tx
            .insert(recordNumberingScheme)
            .values({
              ...change,
              tenantId: caller.tenantId,
              projectId,
              series,
              createdBy: caller.userId,
            })
            .returning()
        : await tx
            .update(recordNumberingScheme)
            .set({ ...change, rowVersion: before.rowVersion + 1, updatedAt: sql`now()` })
            .where(eq(recordNumberingScheme.id, before.id))
            .returning();
    const [row] = rows;
    if (row === undefined) throw stale();
    return row;
  }

  private async issuedSeries(tx: TenantTransaction, projectId: string): Promise<Set<string>> {
    const result = await tx.execute<{ series: string }>(
      sql`select distinct series from record_number_counter where project_id = ${projectId}`,
    );
    return new Set(result.rows.map((row) => row.series));
  }

  private async nextValue(
    tx: TenantTransaction,
    projectId: string,
    series: string,
    scopeKey: string,
  ): Promise<number> {
    const result = await tx.execute<{ next_value: string }>(sql`
      select next_value from record_number_counter
      where project_id = ${projectId} and series = ${series} and scope_key = ${scopeKey}
    `);
    return Number(result.rows[0]?.next_value ?? 1);
  }

  private async record(
    tx: TenantTransaction,
    caller: SchemeCaller,
    after: SchemeRow,
    before: SchemeRow | undefined,
  ): Promise<void> {
    const state = (row: SchemeRow) => ({
      projectId: row.projectId,
      series: row.series,
      pattern: row.pattern,
      sequenceScope: row.sequenceScope,
      rowVersion: row.rowVersion,
    });
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: before === undefined ? 'numbering.scheme_set' : 'numbering.scheme_changed',
      recordType: 'record_numbering_scheme',
      recordId: after.id,
      ...(before === undefined ? {} : { before: state(before) }),
      after: state(after),
    });
  }
}

function toResponse(row: SchemeRow, isFrozen: boolean): SchemeResponse {
  const sequenceScope: SequenceScope =
    SEQUENCE_SCOPES.find((candidate) => candidate === row.sequenceScope) ?? 'project_type';
  return {
    series: row.series,
    pattern: row.pattern,
    sequenceScope,
    isDefault: false,
    isFrozen,
    rowVersion: row.rowVersion,
  };
}
