/**
 * `ContractDates` (contracts design section 5): the completion date of a main contract and every
 * change to it. The employer's side records and corrects it; an accepted extension of time is
 * appended by the variations engine through `appendAccepted`, which no route calls. Every method
 * runs in the caller's scoped transaction.
 */
import {
  type AppendContractDate,
  CONTRACT_DATE_MAX,
  CONTRACT_DATE_MIN,
  CONTRACT_PROBLEM_CODES,
  type ContractDatesView,
  type ContractProblemCode,
} from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { ContractCaller } from './contract-caller.js';
import { addDays, daysBetween, ledgerDates } from './contract-date-ledger.js';
import {
  contractDateRows,
  type ContractDateRow,
  insertContractDate,
  lockContractDates,
} from './contract-dates.repository.js';
import {
  ContractError,
  isMovedChain,
  redactedDatabaseError,
  staleContractDates,
  toContractError,
} from './contract-errors.js';
import type { ContractRecords } from './contract-records.js';
import type { ContractRegisterService } from './contract-register.service.js';
import { primaryMainContract } from './contracts.repository.js';

const refused = (code: ContractProblemCode, message: string): ContractError =>
  new ContractError(code, 422, message);

export interface ContractDatesDependencies {
  readonly register: Pick<ContractRegisterService, 'get' | 'writable' | 'bump'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly records: ContractRecords;
}

interface NewEntry {
  readonly kind: ContractDateRow['kind'];
  readonly dateAfter: string;
  readonly reason: string;
  readonly daysDelta: number;
  readonly dateStated?: string;
  readonly correctsSeq?: number;
  readonly eotClaimId?: string;
}

export interface AcceptedExtension {
  readonly eotClaimId: string;
  readonly daysAccepted: number;
  readonly reason: string;
}

export class ContractDates {
  constructor(private readonly deps: ContractDatesDependencies) {}

  /** The ledger of `contractId`, or of the primary main contract when none is named. */
  async get(tx: TenantTransaction, contractId?: string): Promise<ContractDatesView> {
    if (contractId !== undefined) await this.deps.register.get(tx, contractId);
    const id = contractId ?? (await primaryMainContract(tx))?.id ?? null;
    return view(id, id === null ? [] : await contractDateRows(tx, id));
  }

  /**
   * Records the first date or a correction, from the contract version the caller read. Resolves to
   * the ledger and the contract's new version.
   */
  async append(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    input: AppendContractDate,
    ifMatch: () => number,
  ): Promise<{ readonly dates: ContractDatesView; readonly rowVersion: number }> {
    const header = await this.deps.register.writable(tx, caller, contractId);
    if (header.kind !== 'main') {
      throw refused(
        CONTRACT_PROBLEM_CODES.contractDateNotMain,
        'A completion date is recorded on a main contract.',
      );
    }
    // The route's schema guards the text too; this covers a caller of the port that has no schema.
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    // The version first: it locks the row, so a concurrent append waits and then fails.
    const rowVersion = await this.deps.register.bump(tx, contractId, ifMatch());
    await lockContractDates(tx, contractId);
    const rows = await contractDateRows(tx, contractId);
    await write(tx, this.deps.records, caller, contractId, rows, entryFor(rows, input));
    return { dates: view(contractId, await contractDateRows(tx, contractId)), rowVersion };
  }

  /** The port of the variations engine: `appendAcceptedExtension`. */
  appendAccepted(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    extension: AcceptedExtension,
  ): Promise<ContractDatesView> {
    return appendAcceptedExtension(tx, this.deps, caller, contractId, extension);
  }
}

/**
 * Moves the completion date by the days an accepted claim grants. It takes only the ledger's lock
 * and leaves the contract's version alone: a correction made from an older reading is refused by
 * `lastSeq`. The worker, which has no container, calls it with its own guard and records.
 */
export async function appendAcceptedExtension(
  tx: TenantTransaction,
  { moneyGuard, records }: Pick<ContractDatesDependencies, 'moneyGuard' | 'records'>,
  caller: ContractCaller,
  contractId: string,
  { daysAccepted, eotClaimId, reason }: AcceptedExtension,
): Promise<ContractDatesView> {
  if (!Number.isSafeInteger(daysAccepted) || daysAccepted < 1) {
    throw new RangeError('An accepted extension is a whole number of days, at least one.');
  }
  moneyGuard.checkAll({ reason });
  await lockContractDates(tx, contractId);
  const rows = await contractDateRows(tx, contractId);
  const latest = rows.at(-1);
  if (latest === undefined) throw dateNotSet();
  if (daysBetween(latest.dateAfter, CONTRACT_DATE_MAX) < daysAccepted) throw outOfRange();
  await write(tx, records, caller, contractId, rows, {
    kind: 'eot_accepted',
    dateAfter: addDays(latest.dateAfter, daysAccepted),
    daysDelta: daysAccepted,
    reason,
    eotClaimId,
  });
  return view(contractId, await contractDateRows(tx, contractId));
}

async function write(
  tx: TenantTransaction,
  records: ContractRecords,
  caller: ContractCaller,
  contractId: string,
  rows: readonly ContractDateRow[],
  entry: NewEntry,
): Promise<void> {
  const latest = rows.at(-1);
  const seq = (latest?.seq ?? 0) + 1;
  const dateBefore = latest?.dateAfter ?? null;
  const { daysDelta } = entry;
  try {
    await insertContractDate(tx, {
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId,
      seq,
      dateBefore,
      enteredByParticipantId: caller.participantId,
      ...entry,
    });
  } catch (error) {
    if (isMovedChain(error)) throw staleContractDates();
    throw toContractError(error) ?? redactedDatabaseError(error);
  }
  await records.dateAppended(tx, caller, {
    contractId,
    seq,
    daysDelta,
    dateAfter: entry.dateAfter,
    eotClaimId: entry.eotClaimId ?? null,
  });
}

const dateNotSet = (): ContractError =>
  refused(CONTRACT_PROBLEM_CODES.contractDateNotSet, 'No completion date is recorded yet.');

const outOfRange = (): ContractError =>
  refused(
    CONTRACT_PROBLEM_CODES.contractDateOutOfRange,
    `A completion date is from ${CONTRACT_DATE_MIN} to ${CONTRACT_DATE_MAX}.`,
  );

/** The entry the first date or a correction becomes, after the chain read under the lock. */
function entryFor(rows: readonly ContractDateRow[], input: AppendContractDate): NewEntry {
  if (input.kind === 'initial') {
    if (rows.length > 0) {
      throw refused(
        CONTRACT_PROBLEM_CODES.contractDateAlreadySet,
        'The completion date is already recorded: correct it instead.',
      );
    }
    return { ...input, daysDelta: 0 };
  }
  const latest = rows.at(-1);
  if (latest === undefined) throw dateNotSet();
  if (input.lastSeq !== latest.seq) throw staleContractDates();
  if (!rows.some((row) => row.seq === input.correctsSeq && row.kind !== 'correction')) {
    throw refused(
      CONTRACT_PROBLEM_CODES.contractDateCorrectionInvalid,
      'A correction names the first date or an accepted extension of this contract.',
    );
  }
  const { lastSeq, ...correction } = input;
  const { current, accepted } = ledgerDates([
    ...rows,
    { ...correction, seq: lastSeq + 1, dateStated: input.dateAfter, daysDelta: 0 },
  ]);
  // Zero days takes back an extension entered by mistake; less than zero is no extension.
  if ((accepted.get(input.correctsSeq) ?? 0) < 0) {
    throw refused(
      CONTRACT_PROBLEM_CODES.contractDateCorrectionInvalid,
      'A corrected extension does not end before the date it extended.',
    );
  }
  if (current === null || current < CONTRACT_DATE_MIN || current > CONTRACT_DATE_MAX) {
    throw outOfRange();
  }
  return {
    ...correction,
    dateStated: input.dateAfter,
    dateAfter: current,
    daysDelta: daysBetween(latest.dateAfter, current),
  };
}

const view = (contractId: string | null, rows: readonly ContractDateRow[]): ContractDatesView => {
  const { initial, current } = ledgerDates(rows);
  return {
    contractId,
    lastSeq: rows.at(-1)?.seq ?? 0,
    initialCompletionDate: initial,
    currentCompletionDate: current,
    adjustments: rows.map((row) => ({
      seq: row.seq,
      kind: row.kind,
      dateAfter: row.dateAfter,
      dateStated: row.dateStated,
      daysDelta: row.daysDelta,
      correctsSeq: row.correctsSeq,
      eotClaimId: row.eotClaimId,
      reason: row.reason,
      decidedAt: row.enteredAt.toISOString(),
    })),
  };
};
