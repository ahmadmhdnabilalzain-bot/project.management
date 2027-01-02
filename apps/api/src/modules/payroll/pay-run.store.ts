/**
 * Keeps the result of a month's calculation and reads it back. The caller works out the lines
 * (`@pm/payroll`), decides who may do so, and opens the transaction scoped to the employing company.
 * Every figure is sealed here under the person's data key; the audit entry carries counts only.
 */
import { randomUUID } from 'node:crypto';
import type { PayLine, RulePackPin } from '@pm/payroll';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  type ColumnEncryption,
  CRYPTO_ERROR_REASONS,
  CryptoError,
} from '../../platform/crypto/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { decodeFigures, encodeFigures, type LineFigures } from './line-figures.js';
import { PayRunError } from './pay-run.errors.js';
import {
  findRun,
  insertDraftRun,
  type LinePage,
  linesOf,
  lockRun,
  markCalculated,
  type NewPayLineRow,
  ownPersons,
  type PayLineRow,
  replaceLines,
  type RunStamp,
} from './pay-run.repository.js';
import { type PayLineStatus, type PayRunStatus, RECALCULABLE_STATUSES } from './vocabulary.js';

export interface PayRunHolder {
  readonly tenantId: string;
  /** The employing company, the one the transaction is scoped to. */
  readonly ownerOrgId: string;
  readonly actorUserId: string;
}

export interface WorkerLine {
  readonly workerId: string;
  readonly line: PayLine;
}

export interface Calculation {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly lines: readonly WorkerLine[];
  /** The version of the run the figures replace; `null` when the month must have none yet. */
  readonly expectedRowVersion: number | null;
}

export interface StoredPayLine {
  readonly id: string;
  readonly workerId: string;
  readonly personId: string;
  readonly fullName: string;
  readonly status: PayLineStatus;
  /** `null` once the person's key was destroyed: the figures can never be read again. */
  readonly figures: LineFigures | null;
}

export interface StoredPayRun {
  readonly id: string;
  readonly month: string;
  readonly status: PayRunStatus;
  readonly rowVersion: number;
  readonly rulePacks: readonly RulePackPin[];
  readonly rulesVerified: boolean;
  readonly calculatedBy: string | null;
  readonly submittedBy: string | null;
  readonly returnReason: string | null;
  readonly lines: readonly StoredPayLine[];
}

const LINE_TABLE = 'pay_line';
const SEALED_COLUMN = 'sealed';

const firstDay = (month: string) => `${month}-01`;

const pinsOf = (line: PayLine) =>
  line.rulePacks
    .map((pin) => `${pin.pack_id}@${pin.version}#${pin.content_hash}`)
    .sort()
    .join();

/** The rules every line was worked out by; a run freezes one set. */
function stampOf(calculation: Calculation, actorUserId: string): RunStamp {
  const [first, ...others] = calculation.lines;
  if (!first) throw new PayRunError('no_lines');
  const workers = new Set(calculation.lines.map((entry) => entry.workerId));
  if (workers.size !== calculation.lines.length) throw new PayRunError('worker_twice');
  const elsewhere = calculation.lines.filter((entry) => entry.line.month !== calculation.month);
  if (elsewhere.length > 0) {
    throw new PayRunError(
      'line_of_another_month',
      elsewhere.map((entry) => entry.workerId),
    );
  }
  const pins = pinsOf(first.line);
  if (others.some((entry) => pinsOf(entry.line) !== pins)) throw new PayRunError('rules_differ');
  return {
    rulePacks: first.line.rulePacks,
    rulesVerified: calculation.lines.every((entry) => entry.line.rulesVerified),
    actorUserId,
  };
}

export class PayRunStore {
  constructor(
    private readonly encryption: Pick<ColumnEncryption, 'encryptText' | 'decryptText'>,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  /** Stores the month's lines, replacing those of an earlier calculation of the same run. */
  async save(
    tx: TenantTransaction,
    holder: PayRunHolder,
    calculation: Calculation,
  ): Promise<{ readonly runId: string; readonly rowVersion: number }> {
    const stamp = stampOf(calculation, holder.actorUserId);
    const key = { ownerOrgId: holder.ownerOrgId, month: firstDay(calculation.month) };
    const isNew = await this.isNewRun(tx, holder.tenantId, key, stamp, calculation);
    const run = await lockRun(tx, key);
    if (!run) throw new PayRunError('run_changed');
    if (!(RECALCULABLE_STATUSES as readonly string[]).includes(run.status)) {
      throw new PayRunError('run_frozen');
    }
    const rows = await this.sealLines(tx, holder, run.id, calculation.lines);
    await replaceLines(tx, run.id, rows);
    const rowVersion = isNew ? run.rowVersion : run.rowVersion + 1;
    await markCalculated(tx, run.id, stamp, rowVersion);
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: holder.actorUserId,
      action: 'pay_run.calculated',
      recordType: 'pay_run',
      recordId: run.id,
      after: {
        month: calculation.month,
        rowVersion,
        lines: rows.length,
        blocked: rows.filter((row) => row.status === 'blocked').length,
      },
    });
    return { runId: run.id, rowVersion };
  }

  /**
   * The month's run with the figures of a page of lines opened (every line without a page), or
   * nothing when the company has none.
   */
  async read(
    tx: TenantTransaction,
    ownerOrgId: string,
    month: string,
    page?: LinePage,
  ): Promise<StoredPayRun | undefined> {
    const run = await findRun(tx, { ownerOrgId, month: firstDay(month) });
    if (!run) return undefined;
    const lines: StoredPayLine[] = [];
    // One at a time: the transaction has one connection.
    for (const row of await linesOf(tx, run.id, page)) lines.push(await this.openLine(tx, row));
    return {
      id: run.id,
      month,
      status: run.status as PayRunStatus,
      rowVersion: run.rowVersion,
      rulePacks: run.rulePacks,
      rulesVerified: run.rulesVerified,
      calculatedBy: run.calculatedBy,
      submittedBy: run.submittedBy,
      returnReason: run.returnReason,
      lines,
    };
  }

  /** Whether this call made the run. Refuses when the run is not the one the caller last saw. */
  private async isNewRun(
    tx: TenantTransaction,
    tenantId: string,
    key: { ownerOrgId: string; month: string },
    stamp: RunStamp,
    { expectedRowVersion }: Calculation,
  ): Promise<boolean> {
    if (expectedRowVersion === null) {
      if (await insertDraftRun(tx, tenantId, key, stamp)) return true;
      throw new PayRunError('run_exists');
    }
    const run = await lockRun(tx, key);
    if (run?.rowVersion !== expectedRowVersion) throw new PayRunError('run_changed');
    return false;
  }

  private async sealLines(
    tx: TenantTransaction,
    holder: PayRunHolder,
    runId: string,
    lines: readonly WorkerLine[],
  ): Promise<NewPayLineRow[]> {
    const persons = await ownPersons(
      tx,
      holder.ownerOrgId,
      lines.map((entry) => entry.workerId),
    );
    const strangers = lines.filter((entry) => !persons.has(entry.workerId));
    if (strangers.length > 0) {
      throw new PayRunError(
        'not_on_payroll',
        strangers.map((entry) => entry.workerId),
      );
    }
    const rows: NewPayLineRow[] = [];
    for (const { workerId, line } of lines) {
      const id = randomUUID();
      const personId = persons.get(workerId) ?? '';
      const sealed = await this.encryption.encryptText(tx, {
        subjectId: personId,
        text: encodeFigures(line),
        binding: { table: LINE_TABLE, column: SEALED_COLUMN, rowId: id },
      });
      rows.push({
        id,
        tenantId: holder.tenantId,
        ownerOrgId: holder.ownerOrgId,
        employerOrgId: holder.ownerOrgId,
        runId,
        workerId,
        personId,
        status: line.status,
        sealed,
      });
    }
    return rows;
  }

  private async openLine(
    tx: TenantTransaction,
    row: PayLineRow & { readonly fullName: string },
  ): Promise<StoredPayLine> {
    const line = {
      id: row.id,
      workerId: row.workerId,
      personId: row.personId,
      fullName: row.fullName,
      status: row.status as PayLineStatus,
    };
    try {
      const text = await this.encryption.decryptText(tx, {
        subjectId: row.personId,
        envelope: row.sealed,
        binding: { table: LINE_TABLE, column: SEALED_COLUMN, rowId: row.id },
      });
      return { ...line, figures: decodeFigures(text) };
    } catch (error) {
      // An erased person is the one expected case; every other failure is a fault.
      const isErased =
        error instanceof CryptoError && error.reason === CRYPTO_ERROR_REASONS.dataKeyDestroyed;
      if (!isErased) throw error;
      return { ...line, figures: null };
    }
  }
}
