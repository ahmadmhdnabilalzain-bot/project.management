/**
 * Entering, correcting and confirming the hours of a month (design `04-hse-incidents.md` §3.10).
 * The HSE manager or the project manager confirms (`man_hours:approve`), and nobody confirms what
 * they entered or corrected themselves.
 */
import type {
  AddManHours,
  CorrectManHours,
  ManHours,
  ManHoursList,
  PeriodQuery,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import { assertRowVersionMatches, StaleVersionError } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { mayAnywhere } from '../hse.access.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden, hseNotFound, referenceInvalid } from '../hse.errors.js';
import { guardTexts } from '../incidents/incident.guard.js';
import { hoursOf } from './statistics.access.js';
import { monthTaken, ownConfirmation } from './statistics.errors.js';
import type { ManHoursRow, StatisticsRepository } from './statistics.repository.js';

export interface ManHoursDependencies {
  readonly repository: StatisticsRepository;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface ManHoursCommand {
  readonly caller: Caller;
  readonly entryId: string;
  readonly expectedRowVersion: number;
}

const viewOf = (row: ManHoursRow): ManHours => ({
  id: row.id,
  organisationId: row.organisationId,
  month: row.periodStart.slice(0, 7),
  hoursWorked: row.hoursWorked,
  headcountAverage: row.headcountAverage,
  sourceNote: row.sourceNote,
  status: row.status as ManHours['status'],
  rowVersion: row.rowVersion,
});

export class ManHoursService {
  constructor(private readonly deps: ManHoursDependencies) {}

  async list(tx: TenantTransaction, caller: Caller, period: PeriodQuery): Promise<ManHoursList> {
    const organisations = [...(await this.readable(tx, caller, 'man_hours:view'))];
    const rows = await this.deps.repository.entries(tx, caller.projectId, { organisations });
    const items = rows.map(viewOf);
    return {
      items: items.filter(
        ({ month }) =>
          (period.from === undefined || month >= period.from) &&
          (period.to === undefined || month <= period.to),
      ),
    };
  }

  /** The entry as its writer gets it back: a writer need not hold the right to list. */
  async one(tx: TenantTransaction, caller: Caller, entryId: string): Promise<ManHours> {
    return viewOf((await this.reached(tx, caller, entryId, 'man_hours:create')).row);
  }

  /** The rights alone: a stored answer is replayed also later. */
  async assertMayAdd(tx: TenantTransaction, caller: Caller): Promise<void> {
    await this.readable(tx, caller, 'man_hours:create');
  }

  /** The id of the new entry. */
  async add(tx: TenantTransaction, caller: Caller, input: AddManHours): Promise<string> {
    const organisations = await this.readable(tx, caller, 'man_hours:create');
    if (!organisations.has(input.organisationId)) throw referenceInvalid('organisationId');
    const { principal, projectId } = caller;
    const now = this.deps.clock.now();
    if (input.month > dubaiDateOf(now).slice(0, 7)) throw referenceInvalid('month');
    guardTexts(this.deps.moneyGuard, { sourceNote: input.sourceNote });
    const id = randomUUID();
    const added = await this.deps.repository.add(tx, {
      id,
      tenantId: principal.tenantId,
      projectId,
      organisationId: input.organisationId,
      periodStart: `${input.month}-01`,
      hoursWorked: input.hoursWorked,
      headcountAverage: input.headcountAverage,
      sourceNote: input.sourceNote,
      enteredBy: principal.userId,
      enteredAt: now,
    });
    if (!added) throw monthTaken();
    await this.record(tx, caller, 'man_hours.entered', id);
    return id;
  }

  async correct(
    tx: TenantTransaction,
    command: ManHoursCommand,
    input: CorrectManHours,
  ): Promise<ManHours> {
    const { caller, entryId, expectedRowVersion } = command;
    const { row } = await this.reached(tx, caller, entryId, 'man_hours:create');
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    guardTexts(this.deps.moneyGuard, { sourceNote: input.sourceNote });
    return this.save(tx, caller, row, 'man_hours.corrected', {
      ...input,
      status: 'provisional',
      enteredBy: caller.principal.userId,
      enteredAt: this.deps.clock.now(),
      confirmedBy: null,
      confirmedAt: null,
    });
  }

  async confirm(tx: TenantTransaction, command: ManHoursCommand): Promise<ManHours> {
    const { caller, entryId, expectedRowVersion } = command;
    const { principal, projectId } = caller;
    const { row } = await this.reached(tx, caller, entryId, 'man_hours:view');
    if (!mayAnywhere(principal, projectId, 'man_hours:approve')) throw hseForbidden();
    assertRowVersionMatches(expectedRowVersion, row.rowVersion);
    if (row.enteredBy === principal.userId) throw ownConfirmation();
    return this.save(tx, caller, row, 'man_hours.confirmed', {
      status: 'confirmed',
      confirmedBy: principal.userId,
      confirmedAt: this.deps.clock.now(),
    });
  }

  /** The companies whose hours this caller works with. */
  private async readable(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    permission: Permission,
  ): Promise<ReadonlySet<string>> {
    if (!mayAnywhere(principal, projectId, permission)) throw hseForbidden();
    const companies = await this.deps.repository.companies(tx, projectId);
    return hoursOf(tx, this.deps.repository, companies, principal.orgId);
  }

  private async reached(
    tx: TenantTransaction,
    caller: Caller,
    entryId: string,
    permission: Permission,
  ): Promise<{ readonly row: ManHoursRow }> {
    const organisations = await this.readable(tx, caller, permission);
    const row = await this.deps.repository.entry(tx, caller.projectId, entryId);
    if (!row || !organisations.has(row.organisationId)) throw hseNotFound();
    return { row };
  }

  private async save(
    tx: TenantTransaction,
    caller: Caller,
    row: ManHoursRow,
    action: string,
    set: Parameters<StatisticsRepository['change']>[2],
  ): Promise<ManHours> {
    if (!(await this.deps.repository.change(tx, row, set))) {
      throw new StaleVersionError(row.rowVersion, row.rowVersion + 1);
    }
    await this.record(tx, caller, action, row.id);
    const saved = await this.deps.repository.entry(tx, caller.projectId, row.id);
    if (!saved) throw hseNotFound();
    return viewOf(saved);
  }

  private async record(
    tx: TenantTransaction,
    caller: Caller,
    action: string,
    recordId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'man_hours',
      recordId,
    });
  }
}
