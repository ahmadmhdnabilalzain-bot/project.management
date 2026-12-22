import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { isUniqueViolation } from '../database/pg-errors.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { numberTaken, NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import {
  formatPattern,
  type FormatValues,
  type PatternPart,
  scopeKeyOf,
  type TokenValues,
} from './number-pattern.js';
import { readNumberingPlan } from './numbering-plan.js';
import {
  type AllocateNumberInput,
  allocateNumberInputSchema,
  type RecordNumber,
} from './record-number.js';

interface AllocationRow extends Record<string, unknown> {
  readonly value: string | number | null;
}

/**
 * The shared record-number allocator (leader ruling R8: one shared piece, never a local
 * sequence table). Every record module calls `allocateNumber` inside the transaction that
 * inserts the record.
 *
 * - **Gap-free:** the counter is bumped in the CALLER's transaction. If the caller rolls
 *   back, so does the counter, and the number is handed out again. The service never opens
 *   a transaction of its own and never commits.
 * - **Serialised per sequence scope:** the counter row is the queue, so two scopes of one series
 *   never wait for each other. Every allocator shares the series lock and a pattern change takes it
 *   exclusively, so a change cannot slip in between reading the pattern and using it.
 * - **Allocate before audit:** call this before the caller's `AuditWriter.record`. The audit chain
 *   is one lock per tenant and a pattern change holds the series lock while it audits, so the other
 *   order can deadlock (40P01). A test checks the modules.
 * - **Pattern:** the project's latest stored pattern, else the default. A change applies to new
 *   numbers only; after the first number the database keeps the sequence scope (migration P-NUM).
 * - **Unique:** every number goes into `record_number_issue` with the pattern version that made
 *   it. A pattern that would repeat a number of the project, or hit an imported one, fails the allocation with
 *   `NUMBER_TAKEN`: nothing is consumed and nothing is skipped. Changing the pattern clears it.
 * - **A number may contain `/`.** Build URLs and file names with `encodeRecordNumber`.
 * - **No tenant argument:** the tenant comes from the transaction setting `withScope`
 *   binds. The project is read through RLS, so a project of another tenant is not found.
 * - **The transaction must be scoped to the project being numbered.** `record_number_counter`
 *   is class WSH, so its policy needs `app.project_id`. The service reads that setting first
 *   and refuses (`SCOPE_MISMATCH`, a caller bug) when it is unset or names another project,
 *   before the counter is touched, instead of surfacing a confusing RLS error.
 * - **Nothing is consumed on failure:** the counter is touched only for a project that
 *   exists and has a code.
 *
 * Values are `bigint` in the database. They are returned as JS numbers: 2^53 allocations
 * in one series are not reachable, and the CHECK on `next_value` keeps the column sane.
 */
export class NumberingService {
  constructor(
    private readonly logger: Pick<PinoLogger, 'debug'>,
    /** A test's instant for `{YY}`; without it the database clock is used. */
    private readonly clock?: () => Date,
  ) {}

  async allocateNumber(tx: TenantTransaction, input: AllocateNumberInput): Promise<RecordNumber> {
    const parsed = allocateNumberInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.invalidInput,
        'The record series or the project id is not valid.',
        { cause: parsed.error },
      );
    }
    const { projectId, series } = parsed.data;
    const values: TokenValues = parsed.data.values ?? {};

    // Shares the series lock in the same statement; the plan is read by a LATER statement, so it
    // sees whatever committed while this one waited.
    const scope = await tx.execute<{ project_id: string | null }>(
      sql`select nullif(current_setting('app.project_id', true), '') as project_id,
        pm_numbering_share_lock(${projectId}, ${series})`,
    );
    const boundProject = scope.rows[0]?.project_id ?? null;
    if (boundProject?.toLowerCase() !== projectId.toLowerCase()) {
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.scopeMismatch,
        'The transaction is not scoped to the project being numbered. Open it with withScope for that project.',
      );
    }

    const plan = await readNumberingPlan(tx, projectId, series, { at: this.clock?.() });
    const scopeKey = scopeKeyOf(plan.sequenceScope, values);
    const formatValues = { ...values, projectCode: plan.projectCode, year: plan.year };
    // Checked before the counter is touched, so nothing is consumed on failure.
    format(plan.parts, { ...formatValues, sequence: 1 });
    if (scopeKey === undefined) throw valueMissing();

    const result = await tx.execute<AllocationRow>(sql`
      insert into record_number_counter (tenant_id, project_id, series, scope_key, next_value)
      select tenant_id, id, ${series}, ${scopeKey}, 2 from projects where id = ${projectId}
      on conflict (tenant_id, project_id, series, scope_key) do update
        set next_value = record_number_counter.next_value + 1,
            row_version = record_number_counter.row_version + 1,
            updated_at = now()
      returning next_value - 1 as value
    `);
    const value = Number(result.rows[0]?.value);
    if (!Number.isSafeInteger(value) || value < 1) {
      // The database CHECKs make this unreachable. If it ever fires, the data is corrupt:
      // fail the caller's transaction rather than hand out a malformed number.
      throw new NumberingError(
        NUMBERING_ERROR_REASONS.storageInvariant,
        'The record number could not be formed.',
        { cause: new Error(`allocation row out of range: value=${String(result.rows[0]?.value)}`) },
      );
    }
    const formatted = format(plan.parts, { ...formatValues, sequence: value });
    await register(tx, { projectId, series, formatted, value, version: plan.version });

    // Identifiers only, never record content (Standards §5).
    this.logger.debug({ series, projectId, value }, 'Record number allocated');
    return { value, formatted };
  }
}

async function register(
  tx: TenantTransaction,
  issue: {
    readonly projectId: string;
    readonly series: string;
    readonly formatted: string;
    readonly value: number;
    readonly version: number;
  },
): Promise<void> {
  try {
    await tx.execute(sql`
      insert into record_number_issue
        (tenant_id, project_id, series, number, sequence_value, scheme_version)
      select tenant_id, id, ${issue.series}, ${issue.formatted}, ${issue.value}, ${issue.version}
      from projects where id = ${issue.projectId}
    `);
  } catch (error) {
    if (!isUniqueViolation(error, 'record_number_issue_number_uq')) throw error;
    throw numberTaken(issue.formatted, error);
  }
}

const valueMissing = (): NumberingError =>
  new NumberingError(
    NUMBERING_ERROR_REASONS.valueMissing,
    'The number pattern of this project needs a code that was not supplied.',
  );

function format(parts: readonly PatternPart[], values: FormatValues): string {
  const formatted = formatPattern(parts, values);
  if (formatted === undefined) throw valueMissing();
  return formatted;
}
