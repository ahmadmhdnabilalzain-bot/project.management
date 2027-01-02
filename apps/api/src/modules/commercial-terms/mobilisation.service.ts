/** Temporary facilities and permits to start, with their due and done dates (`commercial.md`, C-4). */
import { randomUUID } from 'node:crypto';
import type {
  CreateMobilisationItem,
  MobilisationItem,
  MobilisationList,
  UpdateMobilisationItem,
} from '@pm/contracts';
import { and, asc, eq } from 'drizzle-orm';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { termsForbidden, termsNotFound } from './commercial-terms.errors.js';
import { mobilisationItem } from './persistence/schema.js';
import type { TermsDependencies } from './terms.service.js';

type Row = typeof mobilisationItem.$inferSelect;

/** What a change may move: the audit entry covers the earlier and the new value of each. */
const movable = ({ dueOn, doneOn, withdrawn }: Row) => ({ dueOn, doneOn, withdrawn });

/**
 * Late is about dates alone: a withdrawn item never is. It counts from the date in force, and
 * `firstDueOn` keeps a date that was moved later in sight.
 */
const present = (row: Row, today: string): MobilisationItem => ({
  id: row.id,
  kind: row.kind as MobilisationItem['kind'],
  title: row.title,
  dueOn: row.dueOn,
  firstDueOn: row.firstDueOn,
  doneOn: row.doneOn,
  withdrawn: row.withdrawn,
  late: !row.withdrawn && row.doneOn === null && row.dueOn < today,
  doneLate: !row.withdrawn && row.doneOn !== null && row.doneOn > row.dueOn,
  rowVersion: row.rowVersion,
});

export class MobilisationService {
  constructor(private readonly deps: TermsDependencies) {}

  async list(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
  ): Promise<MobilisationList> {
    const { decisions } = this.deps;
    await decisions.require(tx, caller, 'mobilisation:view');
    const { moneySide } = await decisions.standing(tx, caller, contractId);
    const rows = await tx
      .select()
      .from(mobilisationItem)
      .where(eq(mobilisationItem.contractId, contractId))
      .orderBy(asc(mobilisationItem.dueOn), asc(mobilisationItem.id));
    const today = this.today();
    return {
      items: rows.map((row) => present(row, today)),
      canAdd: moneySide && decisions.may(caller, 'mobilisation:create'),
      canEdit: moneySide && decisions.may(caller, 'mobilisation:edit'),
    };
  }

  async create(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
    input: CreateMobilisationItem,
  ): Promise<MobilisationItem> {
    await this.requireKeeper(tx, caller, contractId, 'mobilisation:create');
    this.deps.moneyGuard.checkAll({ title: input.title });
    const id = randomUUID();
    const now = this.deps.clock.now();
    const [row] = await tx
      .insert(mobilisationItem)
      .values({
        id,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        contractId,
        kind: input.kind,
        title: input.title,
        dueOn: input.dueOn,
        firstDueOn: input.dueOn,
        addedByParticipantId: caller.participantId,
        createdBy: caller.principal.userId,
        createdAt: now,
        updatedBy: caller.principal.userId,
        updatedAt: now,
      })
      .returning();
    if (row === undefined) throw new Error('An inserted item returns its row.');
    await this.note(tx, caller, 'mobilisation_item.created', row);
    return present(row, this.today());
  }

  async update(
    tx: TenantTransaction,
    caller: TermsCaller,
    ref: { readonly contractId: string; readonly itemId: string; readonly rowVersion: number },
    input: UpdateMobilisationItem,
  ): Promise<MobilisationItem> {
    const { contractId, itemId } = ref;
    // The checks come before the lock: a lock needs the write policy, which hides the row.
    await this.requireKeeper(tx, caller, contractId, 'mobilisation:edit');
    const [row] = await tx
      .select()
      .from(mobilisationItem)
      .where(and(eq(mobilisationItem.id, itemId), eq(mobilisationItem.contractId, contractId)))
      .for('update');
    if (row === undefined) throw termsNotFound();
    if (row.rowVersion !== ref.rowVersion) {
      throw new StaleVersionError(ref.rowVersion, row.rowVersion);
    }
    if (input.doneOn !== null && input.doneOn > this.today()) {
      throw new RequestValidationError([
        { path: 'doneOn', message: 'This date cannot lie in the future.' },
      ]);
    }
    const [changed] = await tx
      .update(mobilisationItem)
      .set({
        dueOn: input.dueOn,
        doneOn: input.doneOn,
        withdrawn: input.withdrawn,
        updatedBy: caller.principal.userId,
        updatedAt: this.deps.clock.now(),
      })
      .where(eq(mobilisationItem.id, itemId))
      .returning();
    if (changed === undefined) throw new Error('A locked item is updated.');
    await this.note(tx, caller, 'mobilisation_item.updated', changed, row);
    return present(changed, this.today());
  }

  /** A contracting party with the permission: `404` off the contract, `403` off its money side. */
  private async requireKeeper(
    tx: TenantTransaction,
    caller: TermsCaller,
    contractId: string,
    permission: 'mobilisation:create' | 'mobilisation:edit',
  ): Promise<void> {
    const { decisions } = this.deps;
    await decisions.require(tx, caller, 'mobilisation:view');
    const { moneySide } = await decisions.standing(tx, caller, contractId);
    await decisions.require(tx, caller, permission);
    if (!moneySide) throw termsForbidden();
  }

  private today(): string {
    return dubaiDateOf(this.deps.clock.now());
  }

  private note(
    tx: TenantTransaction,
    caller: TermsCaller,
    action: string,
    item: Row,
    earlier?: Row,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action,
      recordType: 'mobilisation_item',
      recordId: item.id,
      ...(earlier === undefined ? {} : { before: movable(earlier) }),
      after: {
        projectId: caller.projectId,
        participantId: caller.participantId,
        contractId: item.contractId,
        ...movable(item),
      },
    });
  }
}
