/** Lists, logging, editing, assigning, waiving. Repair, check and acceptance are engine decisions. */
import { randomUUID } from 'node:crypto';
import {
  type AssignSnagRequest,
  type CreateSnagListRequest,
  type CreateSnagRequest,
  type EditSnagRequest,
  SNAG_LIMITS,
  SNAG_PRIORITY_DAYS,
  type SnagListRecord,
  type SnagLists,
  type SnagPriority,
  type WaiveSnagRequest,
} from '@pm/contracts';
import { decide, type Permission } from '@pm/policy';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../../platform/calendar/civil-date.js';
import type { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { workingDayFrom } from '../../../platform/calendar/working-calendar.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { signingMainContractors } from '../../../platform/parties/acting-main-contractor.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { anywhereResource } from '../inspections/inspection.access.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { NcrRepository } from '../ncr/ncr.repository.js';
import type { QualityNumbering } from '../quality.numbering.js';
import { mayLogAt, mayOnSnag } from './snag.access.js';
import { ensureSnagChain, SNAG_TEMPLATE_KEY } from './snag-chain.js';
import {
  snagForbidden,
  snagNotFound,
  snagNotEditable,
  snagNotOpen,
  snagReferenceInvalid,
} from './snag.errors.js';
import type { SnagReads } from './snag.read.js';
import {
  SNAG_RECORD_TYPE,
  type SnagListRow,
  type SnagRepository,
  type StoredSnag,
} from './snag.repository.js';

/** The kinds of company whose work a snag can be. */
const DOING_WORK: ReadonlySet<string> = new Set([
  'main_contractor',
  'enabling_contractor',
  'nominated_subcontractor',
  'domestic_subcontractor',
]);

export interface SnagChange {
  readonly caller: Caller;
  readonly id: string;
  readonly expectedRowVersion: number;
}

export interface SnagServiceDependencies {
  readonly repository: SnagRepository;
  readonly reads: Pick<SnagReads, 'visible'>;
  readonly places: Pick<InspectionRepository, 'locationPath'>;
  readonly parties: Pick<NcrRepository, 'party'>;
  readonly numbering: QualityNumbering;
  readonly calendars: Pick<CalendarService, 'forTenant'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'resubmit' | 'systemWithdraw'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

const listOf = (row: SnagListRow): SnagListRecord => ({
  id: row.id,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  scopeLocationNodeId: row.scopeLocationNodeId,
});

export class SnagService {
  constructor(private readonly deps: SnagServiceDependencies) {}

  async lists(tx: TenantTransaction, { projectId }: Caller): Promise<SnagLists> {
    const rows = await this.deps.repository.lists(tx, projectId, SNAG_LIMITS.lists);
    return { items: rows.map(listOf) };
  }

  async list(tx: TenantTransaction, { projectId }: Caller, id: string): Promise<SnagListRecord> {
    const row = await this.deps.repository.findList(tx, projectId, id);
    if (row === null) throw snagNotFound();
    return listOf(row);
  }

  /** The id of the round it opens. */
  async createList(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    input: CreateSnagListRequest,
  ): Promise<string> {
    const { places, moneyGuard, repository } = this.deps;
    const path = await places.locationPath(tx, projectId, input.scopeLocationNodeId);
    if (path === null) throw snagReferenceInvalid('scopeLocationNodeId');
    if (!mayLogAt(principal, projectId, path)) throw snagForbidden();
    moneyGuard.checkAll({ nameEn: input.nameEn, nameAr: input.nameAr });
    const row = {
      id: randomUUID(),
      tenantId: principal.tenantId,
      projectId,
      nameEn: input.nameEn,
      nameAr: input.nameAr ?? null,
      scopeLocationNodeId: input.scopeLocationNodeId,
      createdBy: principal.userId,
    };
    await repository.insertList(tx, row);
    await this.note(tx, { principal, projectId }, 'snag_list', row.id, 'snag_list.created');
    return row.id;
  }

  /** Whether the caller may still log snags here: asked before a stored answer is replayed. */
  assertMayLog({ principal, projectId }: Caller): void {
    const resource = anywhereResource(principal, projectId, 'snag:create');
    if (decide({ principal, permission: 'snag:create', resource }).effect !== 'allow') {
      throw snagForbidden();
    }
  }

  async create(tx: TenantTransaction, caller: Caller, input: CreateSnagRequest): Promise<string> {
    const { repository, numbering, clock } = this.deps;
    const { principal, projectId } = caller;
    const { snagListId, ...fields } = input;
    await this.assertWritable(tx, caller, 'snag:create', fields);
    if ((await repository.findList(tx, projectId, snagListId)) === null) {
      throw snagReferenceInvalid('snagListId');
    }
    const id = randomUUID();
    const at = clock.now();
    const number = await numbering.allocate(tx, projectId, 'snag');
    await repository.insert(tx, {
      ...fields,
      id,
      tenantId: principal.tenantId,
      projectId,
      snagListId,
      ref: number.formatted,
      description: fields.description ?? null,
      ownerOrgId: principal.orgId,
      loggedAt: at,
      createdBy: principal.userId,
    });
    await repository.addHistory(
      tx,
      { tenantId: principal.tenantId, projectId, id },
      { from: null, to: 'open', at, byUser: principal.userId },
    );
    await this.note(tx, caller, SNAG_RECORD_TYPE, id, 'snag.logged');
    return id;
  }

  /** The company that logged it, while no repair is reported. */
  async edit(tx: TenantTransaction, change: SnagChange, input: EditSnagRequest): Promise<void> {
    const { repository, clock } = this.deps;
    const { principal } = change.caller;
    const snag = await this.held(tx, change, 'snag:edit');
    if (snag.ownerOrgId !== principal.orgId) throw snagForbidden();
    if (snag.status !== 'open' && snag.status !== 'assigned') throw snagNotEditable();
    // The open repair step keeps the people chosen for this place and trade.
    const moved =
      input.locationNodeId !== snag.locationNodeId ||
      input.disciplineCode !== snag.disciplineCode.toUpperCase();
    if (moved && snag.status !== 'open') throw snagNotEditable();
    await this.assertWritable(tx, change.caller, 'snag:edit', input);
    await repository.update(tx, snag.id, {
      ...input,
      description: input.description ?? null,
      updatedBy: principal.userId,
      updatedAt: clock.now(),
    });
    await this.note(tx, change.caller, SNAG_RECORD_TYPE, snag.id, 'snag.edited');
  }

  /** The contractor gives the work to a company and starts, or restarts, the three steps. */
  async assign(
    tx: TenantTransaction,
    change: SnagChange & { readonly actor: ActorContext },
    input: AssignSnagRequest,
  ): Promise<void> {
    const { repository, calendars, clock } = this.deps;
    const { principal } = change.caller;
    const snag = await this.held(tx, change, 'snag:assign');
    if (principal.partyType !== 'contractor') throw snagForbidden();
    if (snag.status !== 'open') throw snagNotOpen();
    const fixingOrgId = await this.fixer(tx, change.caller, input);
    const at = clock.now();
    const days = SNAG_PRIORITY_DAYS[snag.priority as SnagPriority];
    const dueOn = workingDayFrom(await calendars.forTenant(tx), addDays(dubaiDateOf(at), days));
    await repository.update(tx, snag.id, {
      status: 'assigned',
      assignedOrgId: input.assignedOrgId,
      fixingOrgId,
      checkerOrgId: principal.orgId,
      assignedAt: at,
      dueOn,
      updatedBy: principal.userId,
      updatedAt: at,
    });
    await repository.addHistory(tx, snag, {
      from: 'open',
      to: 'assigned',
      at,
      byUser: principal.userId,
    });
    const instanceId = await this.startSteps(tx, change.actor, snag);
    await repository.update(tx, snag.id, { workflowInstanceId: instanceId });
    await this.note(tx, change.caller, SNAG_RECORD_TYPE, snag.id, 'snag.assigned');
  }

  /** The client accepts an open defect as it is (design 04 §3.4). No repair is recorded. */
  async waive(tx: TenantTransaction, change: SnagChange, input: WaiveSnagRequest): Promise<void> {
    const { repository, parties, moneyGuard, clock } = this.deps;
    const { principal, projectId } = change.caller;
    const snag = await this.held(tx, change, 'snag:close');
    // Consultants accept repairs under the same permission, and a PMC is not the client.
    const own = await parties.party(tx, projectId, principal.orgId);
    if (own?.partyType !== 'developer') throw snagForbidden();
    if (snag.status !== 'open') throw snagNotOpen();
    moneyGuard.checkAll({ reason: input.reason });
    const at = clock.now();
    await repository.update(tx, snag.id, {
      status: 'waived',
      waivedBy: principal.userId,
      waivedAt: at,
      waivedReason: input.reason,
      updatedBy: principal.userId,
      updatedAt: at,
    });
    await repository.addHistory(tx, snag, {
      from: 'open',
      to: 'waived',
      at,
      byUser: principal.userId,
    });
    await this.note(tx, change.caller, SNAG_RECORD_TYPE, snag.id, 'snag.waived');
  }

  /**
   * Starts the three steps, or opens the next cycle after a failed check. The engine lets only the
   * company that started a run reopen it, so another contractor closes that run and starts its own.
   * `snag` is as it was before this assignment.
   */
  private async startSteps(
    tx: TenantTransaction,
    actor: ActorContext,
    snag: StoredSnag,
  ): Promise<string> {
    const { engine } = this.deps;
    const round = { actor, factsPublic: { snagId: snag.id } };
    const previous = snag.workflowInstanceId;
    if (previous !== null && snag.checkerOrgId === actor.organisationId) {
      await engine.resubmit(tx, { ...round, instanceId: previous });
      return previous;
    }
    if (previous !== null) {
      await engine.systemWithdraw(tx, { instanceId: previous, reasonCode: 'reassigned' });
    }
    await ensureSnagChain(tx, snag.tenantId);
    const snapshot = await engine.submit(tx, {
      ...round,
      record: { type: SNAG_RECORD_TYPE, id: snag.id },
      templateKey: SNAG_TEMPLATE_KEY,
      ...(previous === null ? {} : { previousInstanceId: previous }),
    });
    return snapshot.state.id;
  }

  /** The company itself when it signs in, else the main contractor acting for it (L-061). */
  private async fixer(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    { assignedOrgId, fixingOrgId }: AssignSnagRequest,
  ): Promise<string> {
    const party = await this.deps.parties.party(tx, projectId, assignedOrgId);
    if (party === null || !DOING_WORK.has(party.partyType)) {
      throw snagReferenceInvalid('assignedOrgId');
    }
    if (party.signsIn) return assignedOrgId;
    const mains = await signingMainContractors(tx, projectId);
    const chosen = fixingOrgId ?? (mains.includes(principal.orgId) ? principal.orgId : undefined);
    if (chosen !== undefined && mains.includes(chosen)) return chosen;
    const [only, ...more] = mains;
    if (chosen === undefined && only !== undefined && more.length === 0) return only;
    throw snagReferenceInvalid('fixingOrgId');
  }

  /** The snag, locked, once the caller's right and the version allow a change. */
  private async held(
    tx: TenantTransaction,
    { caller, id, expectedRowVersion }: SnagChange,
    permission: Permission,
  ): Promise<StoredSnag> {
    const snag = await this.deps.reads.visible(tx, caller, id, { lock: true });
    if (!mayOnSnag(caller.principal, caller.projectId, permission, snag)) throw snagForbidden();
    assertRowVersionMatches(expectedRowVersion, snag.rowVersion);
    return snag;
  }

  /** What a snag names must be the project's own, inside the writer's scope, and free of money. */
  private async assertWritable(
    tx: TenantTransaction,
    { principal, projectId }: Caller,
    permission: 'snag:create' | 'snag:edit',
    input: EditSnagRequest,
  ): Promise<void> {
    const { places, moneyGuard } = this.deps;
    const locationPath = await places.locationPath(tx, projectId, input.locationNodeId);
    if (locationPath === null) throw snagReferenceInvalid('locationNodeId');
    const record = {
      ownerOrgId: principal.orgId,
      disciplineCode: input.disciplineCode,
      locationPath,
    };
    if (!mayOnSnag(principal, projectId, permission, record)) throw snagForbidden();
    moneyGuard.checkAll({ title: input.title, description: input.description });
  }

  private note(
    tx: TenantTransaction,
    { principal }: Caller,
    recordType: string,
    recordId: string,
    action: string,
  ): Promise<unknown> {
    return this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType,
      recordId,
    });
  }
}
