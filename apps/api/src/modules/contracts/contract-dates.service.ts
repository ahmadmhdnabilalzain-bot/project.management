/**
 * `ContractDates` (contracts design section 5): the completion date of a main contract and every
 * change to it. The employer's side records and corrects it; an accepted extension of time is
 * appended by the variations engine through `appendAccepted`, which no route calls. Every method
 * runs in the caller's scoped transaction.
 */
import {
  type AppendContractDate,
  CONTRACT_PROBLEM_CODES,
  type ContractDatesView,
  type ContractProblemCode,
} from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { ContractCaller } from './contract-caller.js';
import {
  contractDateRows,
  type ContractDateRow,
  insertContractDate,
  lockContractDates,
} from './contract-dates.repository.js';
import { ContractError, redactedDatabaseError, toContractError } from './contract-errors.js';
import type { ContractRecords } from './contract-records.js';
import type { ContractRegisterService } from './contract-register.service.js';
import { primaryMainContract } from './contracts.repository.js';

const MILLISECONDS_PER_DAY = 86_400_000;

/** Calendar days from one ISO date to another; 0 when there is nothing to count from. */
const daysBetween = (from: string | null, to: string): number =>
  from === null ? 0 : (Date.parse(to) - Date.parse(from)) / MILLISECONDS_PER_DAY;

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);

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
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    // The version first: it locks the row, so a concurrent append waits and then fails.
    const rowVersion = await this.deps.register.bump(tx, contractId, ifMatch());
    await lockContractDates(tx, contractId);
    const rows = await contractDateRows(tx, contractId);
    if (input.kind === 'initial' && rows.length > 0) {
      throw refused(
        CONTRACT_PROBLEM_CODES.contractDateAlreadySet,
        'The completion date is already recorded: correct it instead.',
      );
    }
    if (input.kind === 'correction') {
      if (rows.length === 0) throw dateNotSet();
      if (!rows.some((row) => row.seq === input.correctsSeq)) {
        throw refused(
          CONTRACT_PROBLEM_CODES.contractDateCorrectionInvalid,
          'A correction names an entry of this contract.',
        );
      }
    }
    await this.write(tx, caller, contractId, rows, input);
    return { dates: view(contractId, await contractDateRows(tx, contractId)), rowVersion };
  }

  /**
   * The port of the variations engine: moves the completion date by the days an accepted claim
   * grants. It does not move the contract's version; the slice that calls it does, so that a
   * correction made from an older reading is refused.
   */
  async appendAccepted(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    extension: AcceptedExtension,
  ): Promise<ContractDatesView> {
    this.deps.moneyGuard.checkAll({ reason: extension.reason });
    await lockContractDates(tx, contractId);
    const rows = await contractDateRows(tx, contractId);
    const latest = rows.at(-1);
    if (latest === undefined) throw dateNotSet();
    await this.write(tx, caller, contractId, rows, {
      kind: 'eot_accepted',
      dateAfter: addDays(latest.dateAfter, extension.daysAccepted),
      reason: extension.reason,
      eotClaimId: extension.eotClaimId,
    });
    return view(contractId, await contractDateRows(tx, contractId));
  }

  private async write(
    tx: TenantTransaction,
    caller: ContractCaller,
    contractId: string,
    rows: readonly ContractDateRow[],
    entry: NewEntry,
  ): Promise<void> {
    const latest = rows.at(-1);
    const seq = (latest?.seq ?? 0) + 1;
    const dateBefore = latest?.dateAfter ?? null;
    const daysDelta = daysBetween(dateBefore, entry.dateAfter);
    try {
      await insertContractDate(tx, {
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        contractId,
        seq,
        dateBefore,
        daysDelta,
        enteredByParticipantId: caller.participantId,
        ...entry,
      });
    } catch (error) {
      throw toContractError(error) ?? redactedDatabaseError(error);
    }
    await this.deps.records.dateAppended(tx, caller, {
      contractId,
      seq,
      daysDelta,
      dateAfter: entry.dateAfter,
      eotClaimId: entry.eotClaimId ?? null,
    });
  }
}

const dateNotSet = (): ContractError =>
  refused(CONTRACT_PROBLEM_CODES.contractDateNotSet, 'No completion date is recorded yet.');

const view = (contractId: string | null, rows: readonly ContractDateRow[]): ContractDatesView => ({
  contractId,
  initialCompletionDate: rows[0]?.dateAfter ?? null,
  currentCompletionDate: rows.at(-1)?.dateAfter ?? null,
  adjustments: rows.map((row) => ({
    seq: row.seq,
    kind: row.kind,
    dateAfter: row.dateAfter,
    daysDelta: row.daysDelta,
    correctsSeq: row.correctsSeq,
    eotClaimId: row.eotClaimId,
    reason: row.reason,
    decidedAt: row.enteredAt.toISOString(),
  })),
});
