/**
 * Reading, starting and changing a project's programme (design programme.md). Every method runs
 * inside the caller's project-scoped transaction; who may call it is the route's decision.
 */
import type { BaselineInput } from './baseline.file.js';
import { randomUUID } from 'node:crypto';
import type {
  ChangeProgramme,
  CreateProgramme,
  Programme,
  ProgrammeActivity,
  ProgrammeActivityInput,
  ProgrammeCalendar,
  ProgrammeLink,
  ProgrammeReceipt,
} from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { ProjectCalendarRepository } from '../../platform/calendar/index.js';
import { readCalendar } from '../../platform/calendar/calendar-admin.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ProgressRepository } from '../progress/progress.repository.js';
import { assertNotAnotherContractor, assertOwner } from './programme.access.js';
import { ProgrammeError } from './programme.errors.js';
import type { ProgrammeRepository, ProgrammeRow } from './programme.repository.js';
import {
  applyChange,
  calculate,
  emptyState,
  linkKey,
  type ProgrammeState,
} from './programme.state.js';
import { calendarsOf, changedActivities, writeCalendars, writeState } from './programme.writer.js';

export interface ProgrammeCaller {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

export interface ProgrammeDeps {
  readonly repository: ProgrammeRepository;
  readonly calendars: ProjectCalendarRepository;
  readonly participants: Pick<ProgressRepository, 'participation' | 'mainContractors'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

interface Loaded {
  readonly state: ProgrammeState;
  readonly stored: ReadonlyMap<string, ProgrammeActivity>;
}

export interface ProgrammeContent {
  readonly settings: ProgrammeState['settings'];
  readonly calendars: ProgrammeCalendar[];
  readonly activities: ProgrammeActivityInput[];
  readonly links: ProgrammeLink[];
}

export class ProgrammeService {
  constructor(private readonly deps: ProgrammeDeps) {}

  async get(tx: TenantTransaction, caller: ProgrammeCaller, projectId: string): Promise<Programme> {
    const { ownerOrgId, ...row } = await this.require(tx, projectId, 'share');
    await assertNotAnotherContractor(this.deps.participants, tx, caller, projectId, ownerOrgId);
    const { repository } = this.deps;
    return {
      projectId,
      ...row,
      calendars: await calendarsOf(this.deps, tx, projectId),
      activities: await repository.activities(tx, projectId),
      links: await repository.links(tx, projectId),
    };
  }

  /** The programme with the names of the breakdown, for a file of it. */
  async forExport(tx: TenantTransaction, caller: ProgrammeCaller, projectId: string) {
    return {
      programme: await this.get(tx, caller, projectId),
      nodes: await this.deps.repository.nodeNames(tx, projectId),
    };
  }

  /** What the baseline file is made from. Only the company that owns the programme loads it. */
  async forBaseline(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<BaselineInput> {
    await this.assertOwns(tx, caller, projectId);
    const { repository } = this.deps;
    return {
      nodes: await repository.baselineNodes(tx, projectId),
      activities: await repository.activities(tx, projectId),
      companies: await repository.companies(tx, projectId),
      mainContractorId: caller.orgId,
    };
  }

  /** An empty programme with one calendar: the company's working week and holidays of today. */
  async create(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    input: CreateProgramme,
  ): Promise<ProgrammeReceipt> {
    await this.assertMayWrite(tx, caller, projectId);
    // The calculation refuses a start outside its calendar; an empty programme is calculated so
    // that such a start is never stored.
    calculate(emptyState(input.projectStart));
    const scope = { tenantId: caller.tenantId, projectId };
    const made = await this.deps.repository.create(tx, scope, {
      ownerOrgId: caller.orgId,
      projectStart: input.projectStart,
      createdBy: caller.userId,
    });
    if (!made) {
      // Another main contractor's programme answers as if it were not there.
      const held = await this.require(tx, projectId, 'share');
      assertOwner(caller, held.ownerOrgId);
      throw new ProgrammeError('exists', 'The project has a programme already.');
    }
    const company = await readCalendar(tx);
    await writeCalendars(this.deps, tx, scope, [
      {
        id: randomUUID(),
        name: 'Site week',
        weekdaysOff: [...company.weekendDays],
        holidays: company.holidays.map((holiday) => holiday.date),
        extraWorkingDays: [],
        // Our default (design §7.1); the planner changes it. Only file conversion reads it.
        hoursPerDay: 8,
      },
    ]);
    await this.record(tx, caller, 'programme.created', projectId, {
      projectStart: input.projectStart,
    });
    return { projectId, rowVersion: 1, projectFinish: null };
  }

  /** Applies the change, calculates and stores; a refusal leaves everything as it was. */
  async change(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    expectedVersion: number,
    change: ChangeProgramme,
  ): Promise<ProgrammeReceipt> {
    await this.assertMayWrite(tx, caller, projectId);
    const row = await this.require(tx, projectId, 'update');
    assertOwner(caller, row.ownerOrgId);
    assertRowVersionMatches(expectedVersion, row.rowVersion);
    await this.assertReferences(tx, projectId, change);
    const loaded = await this.load(tx, projectId, row);
    const next = applyChange(loaded.state, change);
    const saved = await this.store(tx, caller, projectId, row, loaded, next);
    return { projectId, rowVersion: saved.rowVersion, projectFinish: saved.projectFinish };
  }

  /** Everything the programme holds is replaced, by an import. */
  async replace(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    expectedVersion: number,
    content: ProgrammeContent,
  ) {
    await this.assertMayWrite(tx, caller, projectId);
    const row = await this.require(tx, projectId, 'update');
    assertOwner(caller, row.ownerOrgId);
    assertRowVersionMatches(expectedVersion, row.rowVersion);
    const loaded = await this.load(tx, projectId, row);
    const next = applyChange(loaded.state, {
      removeActivityIds: [...loaded.state.activities.keys()],
      removeCalendarIds: [...loaded.state.calendars.keys()],
      upsertCalendars: content.calendars,
      upsertActivities: content.activities,
      upsertLinks: content.links,
      settings: content.settings,
    });
    return this.store(tx, caller, projectId, row, loaded, next);
  }

  /** Refuses whoever may not see the programme, without loading it. */
  async assertReads(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<void> {
    const row = await this.require(tx, projectId, 'share');
    await assertNotAnotherContractor(this.deps.participants, tx, caller, projectId, row.ownerOrgId);
  }

  /** The owner's alone, and no change to the programme lands until the command commits. */
  async holdOwned(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<void> {
    const row = await this.require(tx, projectId, 'update');
    assertOwner(caller, row.ownerOrgId);
  }

  /** Refused as "not found" to every company but the one that owns the programme. */
  async assertOwns(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<void> {
    const row = await this.require(tx, projectId, 'share');
    assertOwner(caller, row.ownerOrgId);
  }

  /**
   * Held to commit: the caller's company still owns the programme and it is the version the caller
   * saw. Asked before stored content is compared with anything, so that no report can name it.
   */
  async assertCurrent(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    expectedVersion: number,
  ): Promise<void> {
    const row = await this.require(tx, projectId, 'update');
    assertOwner(caller, row.ownerOrgId);
    assertRowVersionMatches(expectedVersion, row.rowVersion);
  }

  async nodes(tx: TenantTransaction, projectId: string) {
    return this.deps.repository.nodeNames(tx, projectId);
  }

  /** The activities as stored, for a caller that has already asserted who is asking. */
  async activities(tx: TenantTransaction, projectId: string) {
    return this.deps.repository.activities(tx, projectId);
  }

  async assertNode(tx: TenantTransaction, projectId: string, nodeId: string): Promise<void> {
    if (!(await this.deps.repository.knownNodes(tx, projectId, [nodeId])).has(nodeId)) {
      throw new ProgrammeError('referenceInvalid', 'Unknown WBS node.');
    }
  }

  /** Calculates first: a refusal is thrown before anything is written. */
  private async store(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
    row: ProgrammeRow,
    { state, stored }: Loaded,
    next: ProgrammeState,
  ) {
    const calculated = calculate(next);
    const receipt = {
      projectId,
      rowVersion: row.rowVersion + 1,
      projectFinish: calculated.projectFinish,
    };
    await writeState(
      this.deps,
      tx,
      { tenantId: caller.tenantId, projectId },
      state,
      next,
      changedActivities(stored, calculated.activities),
    );
    await this.deps.repository.save(tx, receipt, next.settings);
    await this.record(tx, caller, 'programme.changed', projectId, {
      rowVersion: receipt.rowVersion,
      activities: next.activities.size,
      links: next.links.size,
      projectFinish: receipt.projectFinish,
    });
    return { ...receipt, activities: calculated.activities };
  }

  private async load(tx: TenantTransaction, projectId: string, row: ProgrammeRow): Promise<Loaded> {
    const { repository } = this.deps;
    const calendars = await calendarsOf(this.deps, tx, projectId);
    const activities = await repository.activities(tx, projectId);
    const links = await repository.links(tx, projectId);
    const { ownerOrgId: _owner, rowVersion: _version, projectFinish: _finish, ...settings } = row;
    return {
      state: {
        settings,
        calendars: new Map(calendars.map((calendar) => [calendar.id, calendar])),
        activities: new Map(activities.map((activity) => [activity.id, activity])),
        links: new Map(links.map((link) => [linkKey(link), link])),
      },
      stored: new Map(activities.map((activity) => [activity.id, activity])),
    };
  }

  /** Every WBS node and company a change names is one of this project. */
  private async assertReferences(
    tx: TenantTransaction,
    projectId: string,
    change: ChangeProgramme,
  ): Promise<void> {
    const upserts = change.upsertActivities ?? [];
    const nodes = [...new Set(upserts.map((activity) => activity.wbsNodeId))];
    const companies = [
      ...new Set(upserts.flatMap((a) => (a.responsibleOrgId === null ? [] : [a.responsibleOrgId]))),
    ];
    const knownNodes = await this.deps.repository.knownNodes(tx, projectId, nodes);
    const knownCompanies = await this.deps.repository.knownCompanies(tx, projectId, companies);
    if (
      nodes.some((id) => !knownNodes.has(id)) ||
      companies.some((id) => !knownCompanies.has(id))
    ) {
      throw new ProgrammeError('referenceInvalid', 'Unknown WBS node or company.');
    }
  }

  private async require(
    tx: TenantTransaction,
    projectId: string,
    lock: 'share' | 'update',
  ): Promise<ProgrammeRow> {
    const row = await this.deps.repository.find(tx, projectId, lock);
    if (row === null) throw new ProgrammeError('notFound', 'The project has no programme.');
    return row;
  }

  /** The breakdown of the project, closed to whoever may not read its programme. */
  async nodesFor(tx: TenantTransaction, caller: ProgrammeCaller, projectId: string) {
    const row = await this.deps.repository.find(tx, projectId, 'share');
    if (row !== null) {
      await assertNotAnotherContractor(
        this.deps.participants,
        tx,
        caller,
        projectId,
        row.ownerOrgId,
      );
    }
    return this.nodes(tx, projectId);
  }

  /** RULINGS §15: a suspended party reads and does not write. */
  async assertMayWrite(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    projectId: string,
  ): Promise<void> {
    const access = await this.deps.participants.participation(tx, projectId, caller.orgId);
    if (access !== 'write') {
      throw new ProgrammeError('readOnlyParty', 'The company may not change the programme.');
    }
  }

  private async record(
    tx: TenantTransaction,
    caller: ProgrammeCaller,
    action: string,
    projectId: string,
    facts: Record<string, string | number | null>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'programme',
      recordId: projectId,
      after: { projectId, ...facts },
    });
  }
}
