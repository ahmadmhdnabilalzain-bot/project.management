/** What a permit says: the request, its team, its readings and the project's gas limits. */
import {
  PTW_CONFIRMATION_KINDS,
  PTW_TYPES,
  PTW_TYPE_VERSION,
  type AddPermitReading,
  type CreatePermit,
  type EditPermit,
  type PtwFileRole,
  type PtwTypeKey,
  type PutPermitTeam,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { NumberingService } from '../../../platform/numbering/index.js';
import { rosterEmployers } from '../../roster/index.js';
import { effectiveLimits } from '../limits/domain.js';
import type { HseLimitRepository } from '../limits/hse-limit.repository.js';
import { gasWithinLimit } from './domain/checks.js';
import { isOver, leadTimeMet, validityAllowed } from './domain/lifecycle.js';
import { may } from './permit.access.js';
import {
  leadTimeNotMet,
  notEditable,
  pastValidity,
  permitForbidden,
  referenceInvalid,
  validityExceeded,
} from './permit.errors.js';
import { type Caller, type PermitReads, statusOf } from './permit.read.js';
import type { PermitRepository, StoredPermit } from './permit.repository.js';
import { PERMIT_RECORD_TYPE } from './permit.transitions.js';

export interface Change {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

export const PERMIT_SERIES = 'PTW';

const CONFIRMATIONS: ReadonlySet<string> = new Set(PTW_CONFIRMATION_KINDS);

export interface ServiceDependencies {
  readonly repository: PermitRepository;
  readonly reads: PermitReads;
  readonly limits: HseLimitRepository;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class PermitService {
  constructor(private readonly deps: ServiceDependencies) {}

  assertMayCreate({ principal, projectId }: Caller): void {
    const anyPlace = principal.assignments.flatMap((a) => a.locationPrefixes ?? []);
    const allowed = [null, ...anyPlace].some((locationPath) =>
      may(principal, projectId, 'ptw:create', { ownerOrgId: principal.orgId, locationPath }),
    );
    if (!allowed) throw permitForbidden();
  }

  async create(tx: TenantTransaction, caller: Caller, input: CreatePermit): Promise<string> {
    const { principal, projectId } = caller;
    const { repository, numbering, clock } = this.deps;
    const locationPath = await this.place(tx, caller, 'ptw:create', principal.orgId, input);
    const now = clock.now();
    this.assertWindow(input.type, new Date(input.validFrom), new Date(input.validTo), now);
    this.deps.moneyGuard.checkAll({ description: input.description });
    const id = randomUUID();
    const { formatted: ref } = await numbering.allocateNumber(tx, {
      projectId,
      series: PERMIT_SERIES,
    });
    const owner = { tenantId: principal.tenantId, projectId };
    await repository.insert(tx, {
      ...owner,
      id,
      ref,
      ownerOrgId: principal.orgId,
      typeKey: input.type,
      typeVersion: PTW_TYPE_VERSION,
      locationNodeId: input.locationNodeId,
      wbsNodeId: input.wbsNodeId,
      description: input.description,
      lang: input.lang,
      validFrom: new Date(input.validFrom),
      validTo: new Date(input.validTo),
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: now,
      updatedAt: now,
    });
    await repository.addHistory(tx, {
      ...owner,
      permitId: id,
      fromStatus: null,
      toStatus: 'requested',
      cause: 'user',
      byUser: principal.userId,
      at: now,
    });
    await this.record(tx, caller, id, 'ptw.requested', { ref, locationPath });
    return id;
  }

  async edit(tx: TenantTransaction, change: Change, patch: EditPermit): Promise<void> {
    const permit = await this.editable(tx, change);
    const { repository, clock, moneyGuard } = this.deps;
    const { caller } = change;
    if (patch.locationNodeId !== undefined || patch.wbsNodeId !== undefined) {
      await this.place(tx, caller, 'ptw:edit', permit.ownerOrgId, {
        locationNodeId: patch.locationNodeId ?? permit.locationNodeId,
        wbsNodeId: patch.wbsNodeId ?? permit.wbsNodeId,
      });
    }
    const validFrom = patch.validFrom === undefined ? permit.validFrom : new Date(patch.validFrom);
    const validTo = patch.validTo === undefined ? permit.validTo : new Date(patch.validTo);
    if (patch.validFrom !== undefined || patch.validTo !== undefined) {
      this.assertWindow(permit.typeKey as PtwTypeKey, validFrom, validTo, clock.now());
    }
    moneyGuard.checkAll({ description: patch.description });
    const files =
      patch.files === undefined ? permit.files : await this.files(tx, permit, patch.files);
    await repository.update(tx, permit.id, {
      validFrom,
      validTo,
      files,
      locationNodeId: patch.locationNodeId ?? permit.locationNodeId,
      wbsNodeId: patch.wbsNodeId ?? permit.wbsNodeId,
      description: patch.description ?? permit.description,
      lang: patch.lang ?? permit.lang,
      updatedBy: caller.principal.userId,
      updatedAt: clock.now(),
    });
    await this.record(tx, caller, permit.id, 'ptw.edited', { changed: Object.keys(patch) });
  }

  /** Replaces the team. A worker is one of the company's own, on this project's roster. */
  async putTeam(tx: TenantTransaction, change: Change, input: PutPermitTeam): Promise<void> {
    const permit = await this.editable(tx, change);
    const { repository } = this.deps;
    const { projectId } = change.caller;
    const ids = (pick: 'workerId' | 'userId') =>
      input.members.flatMap((member) => (member[pick] === undefined ? [] : [member[pick]]));
    const workers = await rosterEmployers(tx, projectId, ids('workerId'));
    const users = await repository.memberCompanies(tx, projectId, ids('userId'));
    const seen = new Set<string>();
    const rows = input.members.map((member, index) => {
      const field = `members.${String(index)}`;
      const employer =
        member.workerId === undefined
          ? users.get(member.userId ?? '')
          : workers.get(member.workerId);
      // A person with a login is on the team of their own company's permit only: a subcontractor
      // has none (L-061), and naming another company's user with their company is not a way in.
      const isForeign = member.workerId === undefined && employer !== permit.ownerOrgId;
      if (isForeign || employer !== member.employerOrgId) {
        throw referenceInvalid(`${field}.employerOrgId`);
      }
      const key = `${member.workerId ?? member.userId ?? ''}:${member.role}`;
      if (seen.has(key)) {
        throw new RequestValidationError([
          { path: field, message: 'This person is listed twice.' },
        ]);
      }
      seen.add(key);
      return {
        tenantId: permit.tenantId,
        projectId: permit.projectId,
        permitId: permit.id,
        ownerOrgId: permit.ownerOrgId,
        workerId: member.workerId ?? null,
        userId: member.userId ?? null,
        employerOrgId: employer,
        role: member.role,
      };
    });
    await repository.replaceTeam(tx, permit.id, rows);
    await repository.update(tx, permit.id, {
      teamRoles: [...new Set(rows.map((row) => row.role))],
      updatedBy: change.caller.principal.userId,
      updatedAt: this.deps.clock.now(),
    });
    // A count only: no name goes into the audit trail.
    await this.record(tx, change.caller, permit.id, 'ptw.team_listed', { members: rows.length });
  }

  /** A gas test or a confirmation. Readings are appended and never changed. */
  async addReading(tx: TenantTransaction, change: Change, input: AddPermitReading): Promise<void> {
    const permit = await this.held(tx, change, 'ptw:edit');
    const { repository, moneyGuard, clock } = this.deps;
    const confirmation = CONFIRMATIONS.has(input.kind);
    if (confirmation === (input.value !== undefined)) {
      throw new RequestValidationError([
        {
          path: 'value',
          message: confirmation ? 'A confirmation has no value.' : 'A gas test needs its value.',
        },
      ]);
    }
    moneyGuard.checkAll({ instrumentRef: input.instrumentRef });
    const stored = await this.deps.limits.list(tx, permit.projectId, permit.ownerOrgId);
    const limits = effectiveLimits(
      stored.filter((limit) => !limit.own),
      stored.filter((limit) => limit.own),
    );
    const value = input.value ?? null;
    await repository.addReading(tx, {
      tenantId: permit.tenantId,
      projectId: permit.projectId,
      permitId: permit.id,
      kind: input.kind,
      value,
      instrumentRef: input.instrumentRef ?? null,
      withinLimit: confirmation || gasWithinLimit(input.kind, value, limits),
      takenBy: change.caller.principal.userId,
      takenAt: clock.now(),
    });
    await this.touch(tx, change.caller, permit.id);
    await this.record(tx, change.caller, permit.id, 'ptw.reading_recorded', { kind: input.kind });
  }

  /** The permit, locked, of the caller's own company, which still takes this command. */
  private async held(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: Change,
    permission: Permission,
  ): Promise<StoredPermit> {
    const permit = await this.deps.reads.visible(tx, caller, id, { lock: true });
    const { principal, projectId } = caller;
    if (permit.ownerOrgId !== principal.orgId || !may(principal, projectId, permission, permit)) {
      throw permitForbidden();
    }
    assertRowVersionMatches(expectedRowVersion, permit.rowVersion);
    if (isOver(statusOf(permit, this.deps.clock.now()))) throw pastValidity();
    return permit;
  }

  /** What is asked for may change only before it is sent, or after it came back. */
  private async editable(tx: TenantTransaction, change: Change): Promise<StoredPermit> {
    const permit = await this.held(tx, change, 'ptw:edit');
    if (permit.status !== 'requested' && permit.status !== 'rejected') throw notEditable();
    return permit;
  }

  private async place(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    permission: Permission,
    ownerOrgId: string,
    at: { readonly locationNodeId: string; readonly wbsNodeId: string },
  ): Promise<string> {
    const { repository } = this.deps;
    const locationPath = await repository.locationPath(tx, projectId, at.locationNodeId);
    if (locationPath === null) throw referenceInvalid('locationNodeId');
    if (!may(principal, projectId, permission, { ownerOrgId, locationPath })) {
      throw permitForbidden();
    }
    if (!(await repository.isWbsNode(tx, projectId, at.wbsNodeId))) {
      throw referenceInvalid('wbsNodeId');
    }
    return locationPath;
  }

  private assertWindow(type: PtwTypeKey, validFrom: Date, validTo: Date, now: Date): void {
    if (!validityAllowed(validFrom, validTo)) throw validityExceeded();
    if (validTo <= now) throw pastValidity();
    if (!leadTimeMet(PTW_TYPES[type].leadDays, validFrom, now)) throw leadTimeNotMet();
  }

  /** The new file map: each file is one of this permit's own, and it passed its scan. */
  private async files(
    tx: TenantTransaction,
    permit: StoredPermit,
    patch: NonNullable<EditPermit['files']>,
  ): Promise<Record<string, string>> {
    const available = await this.deps.repository.availableFiles(tx, permit.id);
    const next = new Map(Object.entries(permit.files));
    for (const [role, id] of Object.entries(patch) as [PtwFileRole, string | null | undefined][]) {
      if (id === undefined) continue;
      if (id === null) {
        next.delete(role);
        continue;
      }
      if (!available.has(id)) throw referenceInvalid(`files.${role}`);
      next.set(role, id);
    }
    return Object.fromEntries(next);
  }

  /** Moves the version when only a part of the permit changed. */
  private async touch(tx: TenantTransaction, { principal }: Caller, id: string): Promise<void> {
    await this.deps.repository.update(tx, id, {
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
  }

  private async record(
    tx: TenantTransaction,
    { principal }: Caller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: PERMIT_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
