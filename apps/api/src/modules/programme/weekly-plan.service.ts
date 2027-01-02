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
import { score, underMainContractor, type Week, weekOf } from './weekly-plan.rules.js';
import type { Company, StoredCommitment, WeeklyPlanRepository } from './weekly-plan.repository.js';

/** A limited reader commits for its own company only. */
const ownOnly = (contractors: readonly Company[], caller: ProgrammeCaller, reach: Reach) =>
  reach === 'own'
    ? contractors.filter((company) => company.orgId === caller.orgId)
    : [...contractors];

/**
 * Another main contractor removes only what it recorded itself, never what the programme's owner
 * recorded for it; row security holds the same. A reader removes nothing.
 */
const mayRemove = (item: StoredCommitment, caller: ProgrammeCaller, reach: Reach) =>
  reach === 'owner' || (reach === 'own' && item.recordedByOrgId === caller.orgId);

const shown = (
  { recordedByOrgId, ...item }: StoredCommitment,
  caller: ProgrammeCaller,
  reach: Reach,
): Commitment => ({
  ...item,
  isRemovable: mayRemove({ ...item, recordedByOrgId }, caller, reach),
});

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
    const { commitments, contractors } = await this.namedFor(
      tx,
      caller,
      projectId,
      await this.deps.plans.ofWeek(tx, projectId, week.weekStart),
    );
    const companies = new Map(commitments.map(({ company }) => [company.orgId, company]));
    return {
      ...week,
      commitments: commitments.map((item) => shown(item, caller, reach)),
      total: score(commitments),
      companies: [...companies.values()]
        .sort((a, b) => a.nameEn.localeCompare(b.nameEn, 'en'))
        .map((company) => ({
          ...company,
          ...score(commitments.filter((item) => item.company.orgId === company.orgId)),
        })),
      contractors: ownOnly(contractors, caller, reach),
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
    const activity = await plans.activity(tx, projectId, input.activityId);
    const contractors = ownOnly(await plans.contractors(tx, projectId), caller, reach);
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
      recordedByOrgId: caller.orgId,
      note: input.note ?? null,
      createdBy: caller.userId,
    });
    await this.record(tx, caller, projectId, 'programme.committed', {
      commitmentId: id,
      weekStart: week.weekStart,
      activityId: activity.id,
      companyOrgId: input.companyOrgId,
    });
    return shown(await this.find(tx, projectId, id), caller, reach);
  }

  async answer(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    id: string,
    result: CommitmentResult,
  ): Promise<Commitment> {
    const reach = await this.deps.programmes.reach(tx, caller, projectId, 'update');
    assertMayCommit(reach);
    const earlier = await this.find(tx, projectId, id);
    const week = this.weekOf(earlier.weekStart);
    if (!week.isOpenForResults) {
      // Open for commitments and not for results: the week is still to come.
      throw week.isOpenForCommitments
        ? new ProgrammeError('weekNotStarted', 'That week has not started.')
        : new ProgrammeError('weekClosed', 'Answers close 14 days after the week ends.');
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
    return shown(await this.find(tx, projectId, id), caller, reach);
  }

  /** Only what nobody has answered, in a week still running: the score cannot be tidied later. */
  async remove(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    id: string,
  ): Promise<{ id: string }> {
    const reach = await this.deps.programmes.reach(tx, caller, projectId, 'update');
    assertMayCommit(reach);
    const commitment = await this.find(tx, projectId, id);
    if (!mayRemove(commitment, caller, reach)) {
      throw new ProgrammeError('recordedByAnother', 'Only who recorded it may remove it.');
    }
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

  /** The plan as this caller may read it: whoever keeps it sees every company by name. */
  private async namedFor(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    commitments: readonly StoredCommitment[],
  ) {
    const { plans } = this.deps;
    const contractors = await plans.contractors(tx, projectId);
    const keeper = await plans.keeper(tx, projectId);
    if (keeper === undefined || keeper.orgId === caller.orgId) {
      return { commitments: [...commitments], contractors };
    }
    const domestic = await plans.domesticSubcontractors(tx, projectId);
    return {
      commitments: underMainContractor(commitments, domestic, keeper),
      contractors: contractors.filter((company) => !domestic.has(company.orgId)),
    };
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
