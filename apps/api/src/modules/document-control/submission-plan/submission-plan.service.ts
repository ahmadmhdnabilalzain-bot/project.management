import type {
  CreateSubmissionPlanItem,
  SaveSubmissionPlanItem,
  SubmissionPlan,
  SubmissionPlanChoices,
  SubmissionPlanImport,
  SubmissionPlanItem,
} from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { Clock } from '../../../platform/events/clock.js';
import { assertRowVersionMatches, parseIfMatch } from '../../../platform/concurrency/index.js';
import { refuseFaults, type Fault } from '../../../platform/csv/checked-rows.js';
import type { Database } from '../../../platform/database/database.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { defaultReviewDays } from './domain/plan-dates.js';
import { readPlanFile, type PlanRow } from './domain/plan-file.js';
import type { PlanCaller } from './submission-plan.access.js';
import {
  planItemNotFound,
  planItemWithdrawn,
  plannedAlready,
  unknownPlanReference,
} from './submission-plan.errors.js';
import { toPlanItem } from './submission-plan.mapper.js';
import * as repository from './submission-plan.repository.js';

export interface SubmissionPlanDependencies {
  readonly database: Database;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export interface PlanTarget {
  readonly caller: PlanCaller;
  readonly projectId: string;
}

const RECORD = 'submission_plan_item';
const PLANNED_ONCE = 'submission_plan_items_planned_uq';

export class SubmissionPlanService {
  constructor(private readonly deps: SubmissionPlanDependencies) {}

  list(target: PlanTarget): Promise<SubmissionPlan> {
    const { caller, projectId } = target;
    return this.scoped(target, async (tx) => {
      const ownedBy = caller.reads === 'own' ? caller.orgId : undefined;
      const rows = await repository.readItems(tx, projectId, { ownedBy });
      const today = this.today();
      return { data: rows.map((row) => toPlanItem(row, caller, today)), mayAdd: caller.mayPlan };
    });
  }

  choices(target: PlanTarget): Promise<SubmissionPlanChoices> {
    return this.scoped(target, async (tx) => {
      const systems = await repository.systemIds(tx, target.projectId);
      return {
        systems: [...systems]
          .map(([code, id]) => ({ id, code }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        subcontractors: await repository.subcontractors(tx, target.projectId),
      };
    });
  }

  create(target: PlanTarget, item: CreateSubmissionPlanItem): Promise<SubmissionPlanItem> {
    return this.scoped(target, async (tx) => {
      await this.assertReferences(tx, target, item);
      const row = await this.insert(tx, target, item);
      if (row === undefined) throw plannedAlready();
      await this.record(tx, target, 'submission_plan_item.created', row.id, item);
      return this.one(tx, target, row.id);
    });
  }

  save(
    target: PlanTarget,
    itemId: string,
    change: SaveSubmissionPlanItem,
    ifMatch: string | undefined,
  ): Promise<SubmissionPlanItem> {
    return this.scoped(target, async (tx) => {
      const before = await this.changeable(tx, target, itemId, ifMatch);
      await this.assertReferences(tx, target, change, before);
      const reviewDays = change.reviewDays ?? defaultReviewDays(change.kind);
      try {
        await repository.updateItem(tx, before, { ...change, reviewDays }, target.caller.userId);
      } catch (error) {
        // Renamed onto another planned row.
        if (isUniqueViolation(error, PLANNED_ONCE)) throw plannedAlready();
        throw error;
      }
      await this.record(tx, target, 'submission_plan_item.changed', itemId, change);
      return this.one(tx, target, itemId);
    });
  }

  withdraw(
    target: PlanTarget,
    itemId: string,
    ifMatch: string | undefined,
  ): Promise<SubmissionPlanItem> {
    return this.scoped(target, async (tx) => {
      const before = await this.changeable(tx, target, itemId, ifMatch);
      await repository.updateItem(tx, before, { status: 'withdrawn' }, target.caller.userId);
      await this.record(tx, target, 'submission_plan_item.withdrawn', itemId, {});
      return this.one(tx, target, itemId);
    });
  }

  /** All or nothing: one wrong line, and no row is added. */
  import(target: PlanTarget, csv: string): Promise<SubmissionPlanImport> {
    return this.scoped(target, async (tx) => {
      const { rows, ignoredColumns } = readPlanFile(csv);
      for (const { line, item } of await this.resolved(tx, target.projectId, rows)) {
        const row = await this.insert(tx, target, item);
        if (row === undefined) throw plannedAlready(line);
        await this.record(tx, target, 'submission_plan_item.imported', row.id, item);
      }
      return { added: rows.length, ignoredColumns: [...ignoredColumns] };
    });
  }

  /** Finds the system and the subcontractor each line names. */
  private async resolved(
    tx: TenantTransaction,
    projectId: string,
    rows: readonly PlanRow[],
  ): Promise<{ line: number; item: CreateSubmissionPlanItem }[]> {
    const systems = await repository.systemIds(tx, projectId);
    const subcontractors = new Map(
      (await repository.subcontractors(tx, projectId)).map((company) => [
        company.name.toLowerCase(),
        company.organisationId,
      ]),
    );
    const faults: Fault[] = [];
    const unknown = (line: number, column: string) =>
      faults.push({
        error: { path: `csv.line.${line}.${column}`, message: 'Not in this project.' },
      });
    const found = rows.map(({ line, item, systemCode, subcontractor }) => {
      const systemId = systemCode === undefined ? null : systems.get(systemCode);
      const subcontractorOrgId =
        subcontractor === undefined ? null : subcontractors.get(subcontractor.toLowerCase());
      if (systemId === undefined) unknown(line, 'system_code');
      if (subcontractorOrgId === undefined) unknown(line, 'subcontractor');
      return {
        line,
        item: {
          ...item,
          systemId: systemId ?? null,
          subcontractorOrgId: subcontractorOrgId ?? null,
        },
      };
    });
    refuseFaults(faults);
    return found;
  }

  private insert(tx: TenantTransaction, target: PlanTarget, item: CreateSubmissionPlanItem) {
    const { caller, projectId } = target;
    const values = {
      ...item,
      reviewDays: item.reviewDays ?? defaultReviewDays(item.kind),
      tenantId: caller.tenantId,
      projectId,
      responsibleOrgId: caller.orgId,
    };
    return repository.insertItem(tx, values, caller.userId);
  }

  private async assertReferences(
    tx: TenantTransaction,
    { caller, projectId }: PlanTarget,
    item: CreateSubmissionPlanItem & { readonly submittalId?: string | null },
    before?: repository.PlanItemRow,
  ): Promise<void> {
    const { systemId, subcontractorOrgId, submittalId, kind } = item;
    if (systemId !== null) {
      const systems = await repository.systemIds(tx, projectId);
      if (![...systems.values()].includes(systemId)) throw unknownPlanReference('systemId');
    }
    // A company that has since left stays on a row that named it.
    if (subcontractorOrgId !== null && subcontractorOrgId !== before?.subcontractorOrgId) {
      const known = await repository.subcontractors(tx, projectId);
      if (!known.some((company) => company.organisationId === subcontractorOrgId)) {
        throw unknownPlanReference('subcontractorOrgId');
      }
    }
    if (submittalId === null || submittalId === undefined) return;
    const own = { projectId, ownerOrgId: caller.orgId, submittalId, kind };
    if (!(await repository.isOwnSubmittal(tx, own))) throw unknownPlanReference('submittalId');
  }

  /** The caller's own planned row, as the caller read it. Who may change at all, the route says. */
  private async changeable(
    tx: TenantTransaction,
    { projectId }: PlanTarget,
    itemId: string,
    ifMatch: string | undefined,
  ): Promise<repository.PlanItemRow> {
    const row = await repository.lockItem(tx, projectId, itemId);
    if (row === undefined) throw planItemNotFound();
    assertRowVersionMatches(row.rowVersion, parseIfMatch(ifMatch));
    if (row.status === 'withdrawn') throw planItemWithdrawn();
    return row;
  }

  private async one(
    tx: TenantTransaction,
    { caller, projectId }: PlanTarget,
    itemId: string,
  ): Promise<SubmissionPlanItem> {
    const [row] = await repository.readItems(tx, projectId, { ownedBy: caller.orgId, itemId });
    if (row === undefined) throw planItemNotFound();
    return toPlanItem(row, caller, this.today());
  }

  private today(): string {
    return dubaiDateOf(this.deps.clock.now());
  }

  private async record(
    tx: TenantTransaction,
    { caller }: PlanTarget,
    action: string,
    recordId: string,
    after: object,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: RECORD,
      recordId,
      after: { ...after },
    });
  }

  private scoped<T>(
    { caller, projectId }: PlanTarget,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const { tenantId, orgId: partyOrgId } = caller;
    return this.deps.database.withScope({ tenantId, projectId, partyOrgId }, work);
  }
}
