import { z } from 'zod';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { PARTY_CONTRACT_SERIES } from '../database/schema/contract-number-counter.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from './numbering.errors.js';
import { registerNumber } from './number-register.js';
import {
  formatPattern,
  type FormatValues,
  type PatternPart,
  scopeKeyOf,
  type TokenValues,
  tokensWithoutValue,
  type ValueToken,
} from './number-pattern.js';
import { readNumberingPlan } from './numbering-plan.js';
import {
  type AllocateContractNumberInput,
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
    /** A test's instant for the year tokens; without it the database clock is used. */
    private readonly clock?: () => Date,
  ) {}

  async allocateNumber(tx: TenantTransaction, input: AllocateNumberInput): Promise<RecordNumber> {
    const parsed = parse(input);
    const { projectId, series } = parsed;
    const values: TokenValues = parsed.values ?? {};
    const plan = await this.lockedPlan(tx, projectId, series);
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
    const value = allocated(result.rows[0]);
    const formatted = format(plan.parts, { ...formatValues, sequence: value });
    await registerNumber(tx, { projectId, series, formatted, value, version: plan.version });

    // Identifiers only, never record content (Standards §5).
    this.logger.debug({ series, projectId, value }, 'Record number allocated');
    return { value, formatted };
  }

  /**
   * The next number of one contract's own series. The counter is class CON, so this number says
   * nothing to anyone else, and it stays out of the project's register of references, which
   * everyone on the project reads: the record's own unique index on (contract, reference) refuses a
   * duplicate. Same rules as `allocateNumber` otherwise: the caller's transaction, no gap, and the
   * project's pattern. The series of `PARTY_CONTRACT_SERIES` are for every party of the contract,
   * every other one for its contracting two. Anyone else is told the contract is not there, whether
   * or not a number was ever taken.
   *
   * One counter per contract and series: the series' `sequenceScope` is ignored here, so a pattern
   * scoped by year or by a token does not restart the count.
   */
  async allocateContractNumber(
    tx: TenantTransaction,
    input: AllocateContractNumberInput,
  ): Promise<RecordNumber> {
    const { contractId, ...rest } = input;
    const { projectId, series, values } = parse(rest);
    assertContractId(contractId);
    const plan = await this.lockedPlan(tx, projectId, series);
    const formatValues = { ...values, projectCode: plan.projectCode, year: plan.year };
    format(plan.parts, { ...formatValues, sequence: 1 });

    // The contract is selected only for a party that may take this series: for anyone else nothing
    // is inserted, so the answer is the same with a counter and without one.
    const everyParty = (PARTY_CONTRACT_SERIES as readonly string[]).includes(series);
    const result = await tx.execute<AllocationRow>(sql`
      insert into contract_number_counter (tenant_id, project_id, contract_id, series, next_value)
      select c.tenant_id, c.project_id, c.id, ${series}, 2 from contract c
      where c.id = ${contractId} and c.project_id = ${projectId} and exists (
        select 1 from contract_party p
        where p.tenant_id = c.tenant_id and p.contract_id = c.id
          and p.participant_id = nullif(current_setting('app.participant_id', true), '')::uuid
          and (${everyParty} or p.role in ('employer', 'contractor')))
      on conflict (tenant_id, contract_id, series) do update
        set next_value = contract_number_counter.next_value + 1,
            row_version = contract_number_counter.row_version + 1,
            updated_at = now()
      returning next_value - 1 as value
    `);
    if (result.rows.length === 0) throw contractNotFound();
    const value = allocated(result.rows[0]);
    this.logger.debug({ series, projectId, value }, 'Contract record number allocated');
    return { value, formatted: format(plan.parts, { ...formatValues, sequence: value }) };
  }

  /**
   * The project's pattern for the series, read under the series lock the transaction now shares.
   * Refuses a transaction that is not scoped to the project, before any counter is touched.
   */
  private async lockedPlan(tx: TenantTransaction, projectId: string, series: string) {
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
    return readNumberingPlan(tx, projectId, series, { at: this.clock?.() });
  }
}

function parse(input: AllocateNumberInput) {
  const parsed = allocateNumberInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new NumberingError(
      NUMBERING_ERROR_REASONS.invalidInput,
      'The record series or the project id is not valid.',
      { cause: parsed.error },
    );
  }
  return parsed.data;
}

function assertContractId(contractId: string): void {
  const parsed = z.uuid().safeParse(contractId);
  if (!parsed.success) {
    throw new NumberingError(
      NUMBERING_ERROR_REASONS.invalidInput,
      'The contract id is not valid.',
      {
        cause: parsed.error,
      },
    );
  }
}

function allocated(row: AllocationRow | undefined): number {
  const value = Number(row?.value);
  if (Number.isSafeInteger(value) && value >= 1) return value;
  // The database CHECKs make this unreachable. If it ever fires, the data is corrupt:
  // fail the caller's transaction rather than hand out a malformed number.
  throw new NumberingError(
    NUMBERING_ERROR_REASONS.storageInvariant,
    'The record number could not be formed.',
    { cause: new Error(`allocation row out of range: value=${String(row?.value)}`) },
  );
}

const contractNotFound = (): NumberingError =>
  new NumberingError(NUMBERING_ERROR_REASONS.contractNotFound, 'There is no such contract.');

const valueMissing = (tokens: readonly ValueToken[] = []): NumberingError => {
  const named = tokens.map((token) => `{${token}}`).join(' ');
  return new NumberingError(
    NUMBERING_ERROR_REASONS.valueMissing,
    named === ''
      ? 'The number pattern of this project needs a code that was not supplied.'
      : `The number pattern of this project prints ${named}, and this record has no code for it. A code in a number is 1 to 16 letters and digits.`,
  );
};

function format(parts: readonly PatternPart[], values: FormatValues): string {
  const formatted = formatPattern(parts, values);
  if (formatted === undefined) throw valueMissing(tokensWithoutValue(parts, values));
  return formatted;
}
