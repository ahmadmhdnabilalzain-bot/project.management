/** Site possession, commencement and taking-over, recorded as facts by a party of the contract. */
import { randomUUID } from 'node:crypto';
import type { ContractEvent, ContractEventList, CreateContractEvent } from '@pm/contracts';
import { desc, eq } from 'drizzle-orm';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { contractEvent } from './persistence/schema.js';
import type { TermsDependencies } from './terms.service.js';

const present = (row: typeof contractEvent.$inferSelect, current: boolean): ContractEvent => ({
  id: row.id,
  kind: row.kind as ContractEvent['kind'],
  on: row.onDate,
  note: row.note,
  recordedOn: dubaiDateOf(row.createdAt),
  current,
});

export class ContractEventsService {
  constructor(private readonly deps: TermsDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
  ): Promise<ContractEventList> {
    await this.deps.decisions.require(tx, caller, 'contract_event:view');
    await this.deps.decisions.standing(tx, caller, contractId);
    const rows = await tx
      .select()
      .from(contractEvent)
      .where(eq(contractEvent.contractId, contractId))
      .orderBy(desc(contractEvent.createdAt), desc(contractEvent.id));
    // Newest first, so the first of each kind is the one that holds.
    const seen = new Set<string>();
    const items = rows.map((row) => {
      const current = !seen.has(row.kind);
      seen.add(row.kind);
      return present(row, current);
    });
    return { items, canAdd: this.deps.decisions.may(caller, 'contract_event:create') };
  }

  async create(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
    input: CreateContractEvent,
  ): Promise<ContractEvent & { rowVersion: number }> {
    await this.deps.decisions.require(tx, caller, 'contract_event:view');
    await this.deps.decisions.standing(tx, caller, contractId);
    await this.deps.decisions.require(tx, caller, 'contract_event:create');
    this.deps.moneyGuard.checkAll({ note: input.note });
    const id = randomUUID();
    const [row] = await tx
      .insert(contractEvent)
      .values({
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        contractId,
        kind: input.kind,
        onDate: input.on,
        note: input.note,
        recordedByParticipantId: caller.participantId,
        createdBy: caller.principal.userId,
        createdAt: this.deps.clock.now(),
      })
      .returning();
    if (row === undefined) throw new Error('An inserted event returns its row.');
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: 'contract_event.created',
      recordType: 'contract_event',
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId, contractId },
    });
    return { ...present(row, true), rowVersion: 1 };
  }
}
