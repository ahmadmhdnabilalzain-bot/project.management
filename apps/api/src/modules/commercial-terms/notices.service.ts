/**
 * Notices served under a contract. A party serves one on other parties; the companies it was served
 * on record the reply, and the sender alone withdraws it. Every party of the contract reads it.
 */
import { randomUUID } from 'node:crypto';
import {
  type CloseNotice,
  type CreateNotice,
  NOTICE_LIST_MAX,
  type NoticeDetail,
  type NoticeList,
} from '@pm/contracts';
import { desc, eq, sql } from 'drizzle-orm';
import type { CalendarService } from '../../platform/calendar/calendar.service.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { getContract, listContracts } from '../contracts/index.js';
import { companiesOn } from '../contracts/contract-companies.repository.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import {
  noticeClosed,
  noticeClosedBeforeServed,
  noticeRecipient,
  termsForbidden,
  termsNotFound,
} from './commercial-terms.errors.js';
import { noticeCompany, type NoticeRow, presentNotice } from './notices.present.js';
import { contractNotice } from './persistence/schema.js';
import { replyDueOn } from './reply-due.js';
import type { TermsDependencies } from './terms.service.js';

export interface NoticeDependencies extends TermsDependencies {
  readonly calendars: Pick<CalendarService, 'forTenant'>;
}

export class NoticesService {
  constructor(private readonly deps: NoticeDependencies) {}

  async list(tx: TenantTransaction, caller: TermsCaller): Promise<NoticeList> {
    await this.deps.decisions.require(tx, caller, 'contract_notice:view');
    // Row security keeps only the notices of the caller's contracts. One more says "cut".
    const rows = await tx
      .select()
      .from(contractNotice)
      .orderBy(desc(contractNotice.servedOn), desc(contractNotice.createdAt))
      .limit(NOTICE_LIST_MAX + 1);
    const mine = await listContracts(tx, { participantId: caller.participantId });
    const companies = await companiesOn(
      tx,
      mine.map((contract) => contract.id),
    );
    const contracts = new Map(
      mine.map((contract) => [
        contract.id,
        { reference: contract.reference, parties: companies.get(contract.id) ?? [] },
      ]),
    );
    const today = dubaiDateOf(this.deps.clock.now());
    return {
      items: rows
        .slice(0, NOTICE_LIST_MAX)
        .map((row) =>
          presentNotice(
            row,
            contracts.get(row.contractId) ?? { reference: '', parties: [] },
            today,
          ),
        ),
      truncated: rows.length > NOTICE_LIST_MAX,
      contractChoices: this.deps.decisions.may(caller, 'contract_notice:create')
        ? mine.map((contract) => ({
            id: contract.id,
            reference: contract.reference,
            title: contract.title,
            parties: (companies.get(contract.id) ?? [])
              .filter((party) => party.participantId !== caller.participantId)
              .map(noticeCompany),
          }))
        : [],
    };
  }

  async get(tx: TenantTransaction, caller: TermsCaller, id: string): Promise<NoticeDetail> {
    await this.deps.decisions.require(tx, caller, 'contract_notice:view');
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async create(
    tx: TenantTransaction,
    caller: TermsCaller,
    input: CreateNotice,
  ): Promise<NoticeDetail> {
    await this.deps.decisions.require(tx, caller, 'contract_notice:view');
    const standing = await this.deps.decisions.standing(tx, caller, input.contractId);
    await this.deps.decisions.require(tx, caller, 'contract_notice:create');
    const named = (id: string) => id !== caller.participantId && standing.participantIds.has(id);
    if (!input.servedTo.every(named)) throw noticeRecipient();
    this.deps.moneyGuard.checkAll({ subject: input.subject, clause: input.clause });
    const due =
      input.replyPeriod === undefined
        ? null
        : await replyDueOn(
            tx,
            { ...input, replyPeriod: input.replyPeriod },
            await this.deps.calendars.forTenant(tx),
          );
    const id = randomUUID();
    const now = this.deps.clock.now();
    await tx.insert(contractNotice).values({
      id,
      tenantId: caller.principal.tenantId,
      projectId: caller.projectId,
      contractId: input.contractId,
      number: await this.nextNumber(tx, input.contractId),
      kind: input.kind,
      subject: input.subject,
      clause: input.clause,
      servedOn: input.servedOn,
      servedByParticipantId: caller.participantId,
      servedToParticipantIds: input.servedTo,
      replyPeriod: input.replyPeriod ?? null,
      replyDueOn: due,
      createdBy: caller.principal.userId,
      createdAt: now,
      updatedAt: now,
    });
    await this.note(tx, caller, 'served', id);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  async close(
    tx: TenantTransaction,
    caller: TermsCaller,
    id: string,
    input: CloseNotice,
    expectedRowVersion: number,
  ): Promise<NoticeDetail> {
    await this.deps.decisions.require(tx, caller, 'contract_notice:view');
    const seen = await this.visible(tx, id);
    await this.deps.decisions.require(tx, caller, 'contract_notice:edit');
    // Decided before the lock: a lock needs the write policy, which hides the row from others.
    if (!this.closes(caller, seen, input.status)) throw termsForbidden();
    const row = await this.visible(tx, id, { lock: true });
    if (row.status !== 'open') throw noticeClosed();
    if (row.rowVersion !== expectedRowVersion) {
      throw new StaleVersionError(expectedRowVersion, row.rowVersion);
    }
    if (input.on < row.servedOn) throw noticeClosedBeforeServed();
    await tx
      .update(contractNotice)
      .set({ status: input.status, closedOn: input.on, updatedAt: this.deps.clock.now() })
      .where(eq(contractNotice.id, id));
    await this.note(tx, caller, input.status, id);
    return this.detail(tx, caller, await this.visible(tx, id));
  }

  /** A reply is recorded by a company the notice was served on; a withdrawal by its sender. */
  private closes(caller: TermsCaller, row: NoticeRow, status: CloseNotice['status']): boolean {
    return status === 'replied'
      ? row.servedToParticipantIds.includes(caller.participantId)
      : row.servedByParticipantId === caller.participantId;
  }

  /** Per contract, one at a time: two notices never take the same number. */
  private async nextNumber(tx: TenantTransaction, contractId: string): Promise<number> {
    const key = sql`hashtextextended(${`contract-notice:${contractId}`}, 0)`;
    await tx.execute(sql`select pg_advisory_xact_lock(${key})`);
    const [last] = await tx
      .select({ number: sql<number>`coalesce(max(${contractNotice.number}), 0)::int` })
      .from(contractNotice)
      .where(eq(contractNotice.contractId, contractId));
    return (last?.number ?? 0) + 1;
  }

  private async visible(
    tx: TenantTransaction,
    id: string,
    options?: { readonly lock: true },
  ): Promise<NoticeRow> {
    const query = tx.select().from(contractNotice).where(eq(contractNotice.id, id));
    const [row] = await (options?.lock === true ? query.for('update') : query);
    if (row === undefined) throw termsNotFound();
    return row;
  }

  private async detail(
    tx: TenantTransaction,
    caller: TermsCaller,
    row: NoticeRow,
  ): Promise<NoticeDetail> {
    const contract = await getContract(tx, row.contractId);
    if (contract === null) throw termsNotFound();
    const parties = (await companiesOn(tx, [row.contractId])).get(row.contractId) ?? [];
    const today = dubaiDateOf(this.deps.clock.now());
    const open = row.status === 'open' && this.deps.decisions.may(caller, 'contract_notice:edit');
    return {
      ...presentNotice(row, { reference: contract.reference, parties }, today),
      canMarkReplied: open && this.closes(caller, row, 'replied'),
      canWithdraw: open && this.closes(caller, row, 'withdrawn'),
    };
  }

  private async note(
    tx: TenantTransaction,
    caller: TermsCaller,
    action: string,
    id: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: `contract_notice.${action}`,
      recordType: 'contract_notice',
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}
