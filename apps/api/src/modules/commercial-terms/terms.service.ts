/**
 * The terms of a contract. Every party reads the periods and wordings; the contracting parties state
 * them. Rates and amounts are rows of their own, answered to the money side only, and each reading
 * is audited.
 */
import { randomUUID } from 'node:crypto';
import type {
  CreateMoneyTerm,
  CreateTerm,
  MoneyTerm,
  MoneyTermList,
  Term,
  TermList,
} from '@pm/contracts';
import { desc, eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { Standing, TermsCaller, TermsDecisions } from './commercial-terms.decisions.js';
import { redactedMoneyError, termsForbidden } from './commercial-terms.errors.js';
import { contractMoneyTerm, contractTerm } from './persistence/schema.js';
import { termsInForce } from './term-in-force.js';

export interface TermsDependencies {
  readonly decisions: Pick<TermsDecisions, 'require' | 'may' | 'standing'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly clock: Clock;
}

type TermRow = typeof contractTerm.$inferSelect;

const presentTerm = (row: TermRow, inForce: boolean): Term => ({
  id: row.id,
  key: row.key as Term['key'],
  days: row.days,
  text: row.textValue,
  effectiveFrom: row.effectiveFrom,
  clause: row.clause,
  inForce,
});

export class TermsService {
  constructor(private readonly deps: TermsDependencies) {}

  async list(tx: TenantTransaction, caller: TermsCaller, contractId: string): Promise<TermList> {
    await this.deps.decisions.require(tx, caller, 'contract:view');
    const standing = await this.deps.decisions.standing(tx, caller, contractId);
    const rows = await tx
      .select()
      .from(contractTerm)
      .where(eq(contractTerm.contractId, contractId))
      .orderBy(desc(contractTerm.effectiveFrom), desc(contractTerm.createdAt));
    const held = this.heldToday(rows);
    return {
      items: rows.map((row) => presentTerm(row, held.has(row.id))),
      canAdd: standing.moneySide && this.deps.decisions.may(caller, 'contract:edit'),
      showsMoney: this.maySeeMoney(caller, standing),
    };
  }

  async create(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
    input: CreateTerm,
  ): Promise<Term & { rowVersion: number }> {
    await this.requireStating(tx, caller, contractId);
    this.deps.moneyGuard.checkAll({ text: input.text, clause: input.clause });
    const id = randomUUID();
    const [row] = await tx
      .insert(contractTerm)
      .values({
        ...this.placement(caller, contractId, id),
        key: input.key,
        days: input.days,
        textValue: input.text,
        effectiveFrom: input.effectiveFrom,
        clause: input.clause,
      })
      .returning();
    if (row === undefined) throw new Error('An inserted term returns its row.');
    await this.note(tx, caller, 'contract_term.created', contractId, id);
    const held = input.effectiveFrom <= dubaiDateOf(this.deps.clock.now());
    return { ...presentTerm(row, held), rowVersion: 1 };
  }

  async listMoney(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
  ): Promise<MoneyTermList> {
    await this.deps.decisions.require(tx, caller, 'contract:view');
    const standing = await this.deps.decisions.standing(tx, caller, contractId);
    if (!this.maySeeMoney(caller, standing)) throw termsForbidden();
    const rows = await tx
      .select()
      .from(contractMoneyTerm)
      .where(eq(contractMoneyTerm.contractId, contractId))
      .orderBy(desc(contractMoneyTerm.effectiveFrom), desc(contractMoneyTerm.createdAt));
    const held = this.heldToday(rows);
    await this.note(tx, caller, 'contract_money_term.read', contractId, contractId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        key: row.key as MoneyTerm['key'],
        basisPoints: row.basisPoints,
        amountMinor: row.amountMinor === null ? null : Number(row.amountMinor),
        currency: row.currency,
        effectiveFrom: row.effectiveFrom,
        clause: row.clause,
        inForce: held.has(row.id),
      })),
    };
  }

  async createMoney(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
    input: CreateMoneyTerm,
  ): Promise<{ id: string }> {
    await this.requireStating(tx, caller, contractId);
    this.deps.moneyGuard.checkAll({ clause: input.clause });
    const id = randomUUID();
    try {
      await tx.insert(contractMoneyTerm).values({
        ...this.placement(caller, contractId, id),
        key: input.key,
        basisPoints: input.basisPoints,
        amountMinor: input.amountMinor === undefined ? undefined : BigInt(input.amountMinor),
        currency: input.currency,
        effectiveFrom: input.effectiveFrom,
        clause: input.clause,
      });
    } catch (error) {
      throw redactedMoneyError(error);
    }
    await this.note(tx, caller, 'contract_money_term.created', contractId, id);
    return { id };
  }

  /** `404` for a company that is no party, `403` for a party that is not on the money side. */
  private async requireStating(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
  ): Promise<void> {
    await this.deps.decisions.require(tx, caller, 'contract:view');
    const standing = await this.deps.decisions.standing(tx, caller, contractId);
    await this.deps.decisions.require(tx, caller, 'contract:edit');
    if (!standing.moneySide) throw termsForbidden();
  }

  private maySeeMoney(caller: TermsCaller, standing: Standing): boolean {
    const { decisions } = this.deps;
    return (
      standing.moneySide &&
      (decisions.may(caller, 'contract:view_value') || decisions.may(caller, 'contract:edit'))
    );
  }

  private heldToday(rows: readonly (TermRow | typeof contractMoneyTerm.$inferSelect)[]) {
    const today = dubaiDateOf(this.deps.clock.now());
    return new Set([...termsInForce(rows, today).values()].map((row) => row.id));
  }

  private placement(caller: TermsCaller, contractId: string, id: string) {
    return {
      id,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId,
      enteredByParticipantId: caller.participantId,
      createdBy: caller.principal.userId,
      createdAt: this.deps.clock.now(),
    };
  }

  /** Ids only: an audit row never holds a rate or an amount. */
  private async note(
    tx: TenantTransaction,
    caller: TermsCaller,
    action: string,
    contractId: string,
    recordId: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: action.slice(0, action.indexOf('.')),
      recordId,
      after: { projectId: caller.projectId, participantId: caller.participantId, contractId },
    });
  }
}
