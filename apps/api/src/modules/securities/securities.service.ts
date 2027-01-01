/**
 * Bonds and insurance (`docs/design/commercial.md`). One behaviour for the two: a company on the
 * money side of a contract records and changes; every party of the contract reads what exists and
 * until when; only the money side reads or writes an amount, and each reading of one is audited.
 */
import { randomUUID } from 'node:crypto';
import {
  type EndSecurity,
  type ExtendSecurity,
  SECURITY_LIST_MAX,
  type SecurityStatus,
} from '@pm/contracts';
import { and, desc, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { civilDate, daysBetween, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import {
  completionDates,
  contractParties,
  getContract,
  listContracts,
} from '../contracts/index.js';
import { MONEY_SIDE_ROLES } from '../contracts/contract-values.js';
import { expiryNotice, securityExtension } from './persistence/schema.js';
import type { SecurityCaller, SecurityDecisions } from './securities.decisions.js';
import {
  extensionNotLater,
  redactedValueError,
  securityEnded,
  securityForbidden,
  securityNotFound,
  valueNotEntered,
} from './securities.errors.js';
import type { SecurityRow, SecurityType, SharedFields } from './security-type.js';

export interface SecurityDependencies {
  readonly decisions: Pick<SecurityDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

export interface ContractChoice {
  readonly id: string;
  readonly reference: string;
  readonly title: string | null;
}

export class SecurityService<
  Row extends SecurityRow,
  Input extends { contractId: string },
  Output extends SharedFields,
  ValueInput extends object,
  Value extends ValueInput & { rowVersion: number },
> {
  constructor(
    private readonly type: SecurityType<Row, Input, Output, ValueInput, Value>,
    private readonly deps: SecurityDependencies,
  ) {}

  async list(tx: TenantTransaction, caller: SecurityCaller) {
    await this.deps.decisions.require(tx, caller, this.type.view);
    // One more than the list holds, to say when it is cut.
    const rows = await this.type.list(tx, SECURITY_LIST_MAX + 1);
    const shown = rows.slice(0, SECURITY_LIST_MAX);
    return {
      items: await this.present(tx, shown),
      truncated: rows.length > SECURITY_LIST_MAX,
      contractChoices: await this.contractChoices(tx, caller),
    };
  }

  async get(tx: TenantTransaction, caller: SecurityCaller, id: string) {
    await this.deps.decisions.require(tx, caller, this.type.view);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async create(tx: TenantTransaction, caller: SecurityCaller, input: Input) {
    await this.deps.decisions.require(tx, caller, this.type.create);
    await this.requireMoneySide(tx, caller, input.contractId);
    this.deps.moneyGuard.checkAll(this.type.sharedText(input));
    const id = randomUUID();
    const { tenantId, userId } = caller.principal;
    await this.type.insert(
      tx,
      {
        id,
        tenantId,
        projectId: caller.projectId,
        contractId: input.contractId,
        recordedByParticipantId: caller.participantId,
        createdBy: userId,
      },
      input,
    );
    await this.note(tx, caller, 'created', id);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async extend(
    tx: TenantTransaction,
    caller: SecurityCaller,
    id: string,
    input: ExtendSecurity,
    expectedRowVersion: number,
  ) {
    const row = await this.changeable(tx, caller, id, this.type.edit, expectedRowVersion);
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    if (input.expiresOn <= row.expiresOn) throw extensionNotLater();
    await tx.insert(securityExtension).values({
      id: randomUUID(),
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId: row.contractId,
      [this.type.subjectColumn]: id,
      previousExpiresOn: row.expiresOn,
      expiresOn: input.expiresOn,
      reason: input.reason,
      recordedByParticipantId: caller.participantId,
      recordedAt: this.deps.clock.now(),
    });
    await this.type.change(tx, id, {
      expiresOn: input.expiresOn,
      updatedAt: this.deps.clock.now(),
    });
    await this.note(tx, caller, 'extended', id);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async end(
    tx: TenantTransaction,
    caller: SecurityCaller,
    id: string,
    input: EndSecurity,
    expectedRowVersion: number,
  ) {
    await this.changeable(tx, caller, id, this.type.end, expectedRowVersion);
    this.deps.moneyGuard.checkAll({ reason: input.reason });
    await this.type.change(tx, id, {
      status: input.status,
      endReason: input.reason,
      updatedAt: this.deps.clock.now(),
    });
    await this.note(tx, caller, input.status, id);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async readValue(tx: TenantTransaction, caller: SecurityCaller, id: string): Promise<Value> {
    await this.deps.decisions.require(tx, caller, this.type.view);
    const row = await this.visible(tx, id);
    if (!this.maySeeValue(caller)) throw securityForbidden();
    await this.requireMoneySide(tx, caller, row.contractId);
    const value = await this.type.readValue(tx, id);
    if (value === undefined) throw valueNotEntered();
    await this.note(tx, caller, 'value_read', id);
    return value;
  }

  /** The new version. Without a version the amounts must not exist yet. */
  async writeValue(
    tx: TenantTransaction,
    caller: SecurityCaller,
    id: string,
    input: ValueInput,
    expectedRowVersion: number | undefined,
  ): Promise<number> {
    await this.deps.decisions.require(tx, caller, this.type.view);
    const row = await this.locked(tx, caller, id, this.type.edit);
    const stored = await this.type.readValue(tx, id, { lock: true });
    if (stored?.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion ?? 0, stored?.rowVersion ?? 0);
    }
    const authorship = {
      setByParticipantId: caller.participantId,
      updatedAt: this.deps.clock.now(),
    };
    try {
      if (stored === undefined) {
        const { tenantId } = caller.principal;
        const placement = {
          id,
          tenantId,
          projectId: caller.projectId,
          contractId: row.contractId,
        };
        await this.type.insertValue(tx, { ...placement, ...authorship }, input);
      } else {
        await this.type.changeValue(tx, id, { ...input, ...authorship });
      }
    } catch (error) {
      throw redactedValueError(error);
    }
    await this.note(tx, caller, 'value_set', id);
    return (stored?.rowVersion ?? 0) + 1;
  }

  /** An amount is read with `contract:view_value`, or by whoever keeps this kind of record. */
  private maySeeValue(caller: SecurityCaller): boolean {
    return (
      this.deps.decisions.may(caller, 'contract:view_value') ||
      this.deps.decisions.may(caller, this.type.edit)
    );
  }

  private async onMoneySide(
    tx: TenantTransaction,
    caller: SecurityCaller,
    contractId: string,
  ): Promise<boolean | undefined> {
    const mine = (await contractParties(tx, contractId)).filter(
      (party) => party.participantId === caller.participantId,
    );
    if (mine.length === 0) return undefined;
    return mine.some((party) => (MONEY_SIDE_ROLES as readonly string[]).includes(party.role));
  }

  /** `404` for a contract the company is no party of, `403` for a party that is not on its money. */
  private async requireMoneySide(
    tx: TenantTransaction,
    caller: SecurityCaller,
    contractId: string,
  ): Promise<void> {
    const side = await this.onMoneySide(tx, caller, contractId);
    if (side === undefined) throw securityNotFound();
    if (!side) throw securityForbidden();
  }

  private async visible(
    tx: TenantTransaction,
    id: string,
    options?: { readonly lock: true },
  ): Promise<Row> {
    const row = await this.type.find(tx, id, options);
    if (row === undefined) throw securityNotFound();
    return row;
  }

  /**
   * The record, locked, for a caller who may change it. Whether the caller may is decided before
   * the row is locked: a lock needs the write policy, which hides the row from everybody else.
   */
  private async locked(
    tx: TenantTransaction,
    caller: SecurityCaller,
    id: string,
    permission: SecurityType<Row, Input, Output, ValueInput, Value>['edit'],
  ): Promise<Row> {
    const seen = await this.visible(tx, id);
    await this.deps.decisions.require(tx, caller, permission);
    await this.requireMoneySide(tx, caller, seen.contractId);
    const row = await this.visible(tx, id, { lock: true });
    if (row.status !== 'active') throw securityEnded();
    return row;
  }

  private async changeable(
    tx: TenantTransaction,
    caller: SecurityCaller,
    id: string,
    permission: SecurityType<Row, Input, Output, ValueInput, Value>['edit'],
    expectedRowVersion: number,
  ): Promise<Row> {
    await this.deps.decisions.require(tx, caller, this.type.view);
    const row = await this.locked(tx, caller, id, permission);
    if (row.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, row.rowVersion);
    }
    return row;
  }

  private async present(tx: TenantTransaction, rows: readonly Row[]): Promise<Output[]> {
    const contractIds = [...new Set(rows.map((row) => row.contractId))];
    const completion = await completionDates(tx, contractIds);
    const references = new Map<string, string>();
    for (const contractId of contractIds) {
      references.set(contractId, (await getContract(tx, contractId))?.reference ?? '');
    }
    const today = dubaiDateOf(this.deps.clock.now());
    return rows.map((row) => {
      const needed = this.type.requiredUntil(row) ?? completion.get(row.contractId);
      return this.type.present(row, {
        id: row.id,
        contractId: row.contractId,
        contractReference: references.get(row.contractId) ?? '',
        expiresOn: row.expiresOn,
        status: row.status as SecurityStatus,
        daysLeft: daysBetween(today, civilDate(row.expiresOn)),
        short: row.status === 'active' && needed !== undefined && row.expiresOn < needed,
        rowVersion: row.rowVersion,
      });
    });
  }

  private async detail(tx: TenantTransaction, caller: SecurityCaller, row: Row) {
    const [item] = await this.present(tx, [row]);
    if (item === undefined) throw securityNotFound();
    const moneySide = (await this.onMoneySide(tx, caller, row.contractId)) === true;
    const open = moneySide && row.status === 'active';
    const history = await tx
      .select()
      .from(securityExtension)
      .where(eq(securityExtension[this.type.subjectColumn], row.id))
      .orderBy(desc(securityExtension.recordedAt));
    const [warned] = await tx
      .select({ at: expiryNotice.at })
      .from(expiryNotice)
      .where(
        and(
          eq(expiryNotice[this.type.subjectColumn], row.id),
          eq(expiryNotice.expiresOn, row.expiresOn),
        ),
      )
      .orderBy(desc(expiryNotice.at))
      .limit(1);
    return {
      ...item,
      lastWarningOn: warned === undefined ? null : dubaiDateOf(warned.at),
      extensions: history.map((entry) => ({
        expiresOn: entry.expiresOn,
        previousExpiresOn: entry.previousExpiresOn,
        reason: entry.reason,
        recordedOn: dubaiDateOf(entry.recordedAt),
      })),
      endReason: row.endReason,
      canEdit: open && this.deps.decisions.may(caller, this.type.edit),
      canEnd: open && this.deps.decisions.may(caller, this.type.end),
      showsValue: moneySide && this.maySeeValue(caller),
    };
  }

  private async contractChoices(
    tx: TenantTransaction,
    caller: SecurityCaller,
  ): Promise<ContractChoice[]> {
    if (!this.deps.decisions.may(caller, this.type.create)) return [];
    const mine = await listContracts(tx, { participantId: caller.participantId });
    const choices: ContractChoice[] = [];
    for (const contract of mine) {
      if ((await this.onMoneySide(tx, caller, contract.id)) === true) {
        choices.push({ id: contract.id, reference: contract.reference, title: contract.title });
      }
    }
    return choices;
  }

  private async note(
    tx: TenantTransaction,
    caller: SecurityCaller,
    action: string,
    id: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: `${this.type.name}.${action}`,
      recordType: this.type.name,
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}
