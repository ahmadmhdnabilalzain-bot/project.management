import type {
  AddBaselineItem,
  BaselineSetDetail,
  BaselineSets,
  CreateBaselineSet,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  asConflict,
  nameTaken,
  notIssuedHere,
  notSentOut,
  otherRevisionHeld,
  setChanged,
  setHidden,
  setNotFound,
  setRefused,
} from './baseline.errors.js';
import * as repository from './baseline.repository.js';

export interface BaselineCaller {
  readonly caller: {
    readonly tenantId: string;
    readonly userId: string;
    readonly orgId: string;
  };
  readonly projectId: string;
}

export class BaselineService {
  constructor(
    private readonly database: Database,
    private readonly audit: Pick<AuditWriter, 'record'>,
  ) {}

  list(target: BaselineCaller): Promise<BaselineSets> {
    return this.scoped(target, async (tx) => ({
      data: (await repository.listSets(tx, target.projectId)).map(repository.toBaselineSet),
    }));
  }

  read(target: BaselineCaller, setId: string): Promise<BaselineSetDetail> {
    return this.scoped(target, (tx) => this.detail(tx, target.projectId, setId));
  }

  create(target: BaselineCaller, set: CreateBaselineSet): Promise<BaselineSetDetail> {
    const { projectId } = target;
    return this.scoped(target, async (tx) => {
      if (
        set.supersedesSetId !== undefined &&
        (await repository.findSet(tx, projectId, set.supersedesSetId)) === null
      ) {
        throw setNotFound();
      }
      const row = await repository.insertSet(tx, scopeOf(target), set);
      if (row === null) throw nameTaken();
      await this.record(tx, target, 'baseline_set.created', row.id, set);
      return this.detail(tx, projectId, row.id);
    });
  }

  addItem(
    target: BaselineCaller,
    setId: string,
    item: AddBaselineItem,
  ): Promise<BaselineSetDetail> {
    const { projectId } = target;
    return this.scoped(target, async (tx) => {
      const set = await this.draft(tx, projectId, setId);
      const added =
        'drawingRevisionId' in item
          ? await this.addDrawing(tx, target, set, item.drawingRevisionId)
          : await this.addRequirement(tx, target, set, item.requirementRevisionId);
      if (added) await repository.touchSet(tx, scopeOf(target), setId);
      await this.record(tx, target, 'baseline_set.item_added', setId, item);
      return this.detail(tx, projectId, setId);
    });
  }

  private async addDrawing(
    tx: TenantTransaction,
    target: BaselineCaller,
    set: repository.SetRow,
    revisionId: string,
  ): Promise<boolean> {
    const revision = await repository.sentRevision(tx, set, revisionId);
    if (revision === null) throw notSentOut();
    return repository.insertItem(tx, scopeOf(target), set.id, revisionId, revision);
  }

  /** False when the set holds this very revision: added twice is added once. */
  private async addRequirement(
    tx: TenantTransaction,
    target: BaselineCaller,
    set: repository.SetRow,
    revisionId: string,
  ): Promise<boolean> {
    const revision = await repository.issuedRequirement(tx, set, revisionId);
    if (revision === null) throw notIssuedHere();
    // The set is locked, so nothing else can add one in between.
    const held = await repository.heldRequirement(tx, set.id, revision.requirementSystemId);
    if (held === revisionId) return false;
    if (held !== null) throw otherRevisionHeld();
    await repository.insertRequirementItem(tx, scopeOf(target), set.id, revisionId, revision);
    return true;
  }

  removeItem(target: BaselineCaller, setId: string, itemId: string): Promise<BaselineSetDetail> {
    const { projectId } = target;
    return this.scoped(target, async (tx) => {
      await this.draft(tx, projectId, setId);
      if (!(await repository.deleteItem(tx, setId, itemId))) throw setNotFound();
      await repository.touchSet(tx, scopeOf(target), setId);
      await this.record(tx, target, 'baseline_set.item_removed', setId, { itemId });
      return this.detail(tx, projectId, setId);
    });
  }

  freeze(target: BaselineCaller, setId: string, readAt: number): Promise<BaselineSetDetail> {
    const { projectId } = target;
    const scope = scopeOf(target);
    return this.scoped(target, async (tx) => {
      const set = await this.draft(tx, projectId, setId);
      if (set.rowVersion !== readAt) throw setChanged();
      const held = await repository.itemsOf(tx, setId);
      if (held.length === 0) throw setRefused('An empty set is not frozen.');
      const hidden = await repository.hiddenItemCount(tx, setId);
      if (hidden > 0) throw setHidden(hidden);
      if (await repository.holdsWithdrawn(tx, setId)) {
        throw setRefused('A drawing revision in this set is no longer sent out. Remove it first.');
      }
      const { supersedesSetId } = set;
      if (
        supersedesSetId !== null &&
        !(await repository.markSuperseded(tx, scope, set, supersedesSetId))
      ) {
        throw setRefused('The set it replaces is not the one in force for this discipline.');
      }
      if (set.kind !== 'authority_approved' && (await repository.setInForce(tx, set)) !== null) {
        throw setRefused('Another set is in force. Start a set that says it replaces it.');
      }
      await repository.freeze(tx, scope, setId);
      await this.record(tx, target, 'baseline_set.frozen', setId, { items: held });
      return this.detail(tx, projectId, setId);
    });
  }

  /** The set, locked for a change, while it still takes one. */
  private async draft(tx: TenantTransaction, projectId: string, setId: string) {
    const set = await repository.findSet(tx, projectId, setId, true);
    if (set === null) throw setNotFound();
    if (set.status !== 'draft') throw setRefused('A frozen set does not change.');
    return set;
  }

  private async detail(
    tx: TenantTransaction,
    projectId: string,
    setId: string,
  ): Promise<BaselineSetDetail> {
    const set = await repository.findSet(tx, projectId, setId);
    if (set === null) throw setNotFound();
    return { ...repository.toBaselineSet(set), items: await repository.itemsOf(tx, setId) };
  }

  private record(
    tx: TenantTransaction,
    { caller, projectId }: BaselineCaller,
    action: string,
    setId: string,
    after: object,
  ) {
    return this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'project',
      recordId: projectId,
      after: { setId, ...after },
    });
  }

  private scoped<T>(
    { caller, projectId }: BaselineCaller,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, work).catch(asConflict);
  }
}

const scopeOf = ({ caller, projectId }: BaselineCaller): repository.Scope => ({
  ...caller,
  projectId,
});
