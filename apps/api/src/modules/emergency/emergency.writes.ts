import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MoneyGuard } from '../../platform/money-guard/index.js';
import type { OrgChartRepository } from '../platform/org-chart/org-chart.repository.js';
import {
  assertMayEdit,
  type EmergencyViewer,
  type Standing,
  standingOf,
} from './emergency.access.js';
import { emergencyNotFound } from './emergency.errors.js';
import { readTree } from './emergency.read.js';
import type { EmergencyRepository, PlanRow } from './emergency.repository.js';

export interface EmergencyServiceDependencies {
  readonly repository: EmergencyRepository;
  readonly chart: Pick<OrgChartRepository, 'seats' | 'currentHolders' | 'roles'>;
  readonly moneyGuard: MoneyGuard;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

interface Editing {
  readonly standing: Standing;
  readonly plan: PlanRow;
}

/** What the two services of the tree share: who may write, the plan lock and the answer. */
export abstract class EmergencyWrites {
  constructor(protected readonly deps: EmergencyServiceDependencies) {}

  /** May this caller edit at all. Also asked before a stored answer is replayed. */
  async assertEditor(tx: TenantTransaction, viewer: EmergencyViewer): Promise<Standing> {
    const standing = await standingOf(this.deps.repository, tx, viewer);
    assertMayEdit(standing);
    return standing;
  }

  protected tree(tx: TenantTransaction, viewer: EmergencyViewer, standing: Standing) {
    return readTree(this.deps, tx, viewer, standing, dubaiDateOf(this.deps.clock.now()));
  }

  /** The caller may edit, and the plan is locked until the transaction ends. */
  protected async edit(tx: TenantTransaction, viewer: EmergencyViewer): Promise<Editing> {
    const standing = await this.assertEditor(tx, viewer);
    const plan = await this.deps.repository.plan(tx, viewer.projectId, true);
    if (plan === undefined) throw emergencyNotFound();
    return { standing, plan };
  }

  /** No amount in any free text (R7). Identifiers, numbers and addresses of pages are not text. */
  protected assertWords(words: object): void {
    const free = Object.entries(words).filter(
      (pair): pair is [string, string] =>
        /^(label|instruction|address)(En|Ar)$/.test(pair[0]) && typeof pair[1] === 'string',
    );
    this.deps.moneyGuard.checkAll(Object.fromEntries(free));
  }

  protected async markChanged(
    tx: TenantTransaction,
    viewer: EmergencyViewer,
    plan: PlanRow,
  ): Promise<void> {
    if (plan.status !== 'confirmed' || plan.changedSinceConfirmation) return;
    await this.deps.repository.changePlan(tx, plan, {
      changedSinceConfirmation: true,
      ...this.stamp(viewer),
    });
  }

  protected stamp({ principal }: EmergencyViewer) {
    return { updatedBy: principal.userId, updatedAt: this.deps.clock.now() };
  }

  protected ownership({ principal, projectId }: EmergencyViewer) {
    return {
      tenantId: principal.tenantId,
      projectId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
    };
  }
}
