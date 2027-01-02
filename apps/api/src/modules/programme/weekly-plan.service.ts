/**
 * The weekly plan (design programme.md §6). The programme's company commits and records, for itself
 * or for another company that does site work; another main contractor for itself only, which row
 * security also holds. Consultants and the developer read: their roles have no right to write.
 */
import { randomUUID } from 'node:crypto';
import {
  COMMITMENTS_PER_WEEK,
  type CommitActivity,
  type Commitment,
  type CommitmentResult,
  type WeeklyPlan,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { assertMayCommit, type Reach } from './programme.access.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeCaller, ProgrammeService } from './programme.service.js';
import { score, type Week, weekOf } from './weekly-plan.rules.js';
import type { WeeklyPlanRepository } from './weekly-plan.repository.js';

export class WeeklyPlanService {
  constructor(
    private readonly deps: {
      readonly programmes: ProgrammeService;
      readonly plans: WeeklyPlanRepository;
      readonly audit: AuditWriter;
      readonly clock: Clock;
    },
  ) {}

  async get(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    day: string | undefined,
  ): Promise<WeeklyPlan> {
    const reach = await this.deps.programmes.reach(tx, caller, projectId);
    const week = this.weekOf(day);
    const commitments = await this.deps.plans.ofWeek(tx, projectId, week.weekStart);
    const companies = new Map(commitments.map(({ company }) => [company.orgId, company]));
    return {
      ...week,
      commitments,
      total: score(commitments),
      companies: [...companies.values()]
        .sort((a, b) => a.nameEn.localeCompare(b.nameEn, 'en'))
        .map((company) => ({
          ...company,
          ...score(commitments.filter((item) => item.company.orgId === company.orgId)),
        })),
      contractors: await this.contractorsFor(tx, caller, projectId, reach),
    };
  }

  async commit(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    input: CommitActivity,
  ): Promise<Commitment> {
    const { programmes, plans } = this.deps;
    // Held to the commit: the count and the one-per-company rule see every other writer.
    const reach = await programmes.reach(tx, caller, projectId, 'update');
    assertMayCommit(reach);
    const week = this.weekOf(input.week);
    if (!week.isOpenForCommitments) {
      throw new ProgrammeError('weekClosed', 'That week is over.');
    }
    const { activities } = await programmes.get(tx, caller, projectId);
    const activity = activities.find((candidate) => candidate.id === input.activityId);
    const contractors = await this.contractorsFor(tx, caller, projectId, reach);
    const isDoing = contractors.some((company) => company.orgId === input.companyOrgId);
    if (activity === undefined || activity.status === 'done' || !isDoing) {
      throw new ProgrammeError('referenceInvalid', 'Not open work, or not a company that does it.');
    }
    const committed = await plans.ofWeek(tx, projectId, week.weekStart);
    const isRepeat = committed.some(
      (item) => item.activityId === activity.id && item.company.orgId === input.companyOrgId,
    );
    if (isRepeat) {
      throw new ProgrammeError('alreadyCommitted', 'The company has committed to it already.');
    }
    if (committed.length >= COMMITMENTS_PER_WEEK) {
      throw new ProgrammeError('weekFull', 'The week holds all the commitments it may.');
    }
    const id = randomUUID();
    await plans.insert(tx, {
      tenantId: caller.tenantId,
      projectId,
      id,
      weekStart: week.weekStart,
      activityId: activity.id,
      code: activity.code,
      nameEn: activity.nameEn,
      nameAr: activity.nameAr,
      companyOrgId: input.companyOrgId,
      note: input.note ?? null,
      createdBy: caller.userId,
    });
    await this.record(tx, caller, projectId, 'programme.committed', {
      commitmentId: id,
      weekStart: week.weekStart,
      activityId: activity.id,
      companyOrgId: input.companyOrgId,
    });
    return this.find(tx, projectId, id);
  }

  async answer(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    id: string,
    result: CommitmentResult,
  ): Promise<Commitment> {
    assertMayCommit(await this.deps.programmes.reach(tx, caller, projectId, 'update'));
    const { weekStart } = await this.find(tx, projectId, id);
    if (!this.weekOf(weekStart).isOpenForResults) {
      throw new ProgrammeError('weekNotStarted', 'That week has not started.');
    }
    await this.deps.plans.answer(tx, projectId, id, {
      isDone: result.isDone,
      reason: result.reason ?? null,
      markedBy: caller.userId,
    });
    await this.record(tx, caller, projectId, 'programme.commitment_answered', {
      commitmentId: id,
      isDone: result.isDone,
    });
    return this.find(tx, projectId, id);
  }

  /** Only what nobody has answered, in a week still running: the score cannot be tidied later. */
  async remove(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    id: string,
  ): Promise<{ id: string }> {
    assertMayCommit(await this.deps.programmes.reach(tx, caller, projectId, 'update'));
    const commitment = await this.find(tx, projectId, id);
    if (!this.weekOf(commitment.weekStart).isOpenForCommitments) {
      throw new ProgrammeError('weekClosed', 'That week is over.');
    }
    if (commitment.isDone !== null) {
      throw new ProgrammeError('commitmentAnswered', 'What was answered stays.');
    }
    await this.deps.plans.remove(tx, projectId, id);
    await this.record(tx, caller, projectId, 'programme.commitment_removed', {
      commitmentId: id,
      weekStart: commitment.weekStart,
      activityId: commitment.activityId,
      companyOrgId: commitment.company.orgId,
    });
    return { id };
  }

  /** A limited reader commits for its own company only. */
  private async contractorsFor(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    reach: Reach,
  ) {
    const contractors = await this.deps.plans.contractors(tx, projectId);
    if (reach !== 'own') return contractors;
    return contractors.filter((company) => company.orgId === caller.orgId);
  }

  private weekOf(day: string | undefined): Week {
    const today = dubaiDateOf(this.deps.clock.now());
    return weekOf(day ?? today, today);
  }

  private async find(tx: TenantTransaction, projectId: string, id: string) {
    const commitment = await this.deps.plans.find(tx, projectId, id);
    if (commitment === null) throw new ProgrammeError('notFound', 'There is no such commitment.');
    return commitment;
  }

  private async record(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    action: string,
    after: Readonly<Record<string, string | boolean>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'programme',
      recordId: projectId,
      after: { projectId, ...after },
    });
  }
}
