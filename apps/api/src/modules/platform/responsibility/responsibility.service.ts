import { BLOCKER_OVERSIGHT_PARTY_TYPES, type PartyType } from '@pm/contracts';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { isUniqueViolation } from '../../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import {
  responsibilityForbidden,
  responsibilityReferenceInvalid,
  rowNotFound,
  rowRetired,
  scopeTaken,
} from './responsibility.errors.js';
import type {
  NewResponsibility,
  ResolveQuery,
  ResponsibilityChange,
  ResponsibilityRow,
  ResponsibilityViewer,
} from './responsibility.model.js';
import { ResponsibilityResolver } from './responsibility.port.js';
import { rank, type Resolution } from './responsibility.ranking.js';
import type { ResponsibilityRepository, RowFilter } from './responsibility.repository.js';

/** Design section 5: the main contractor and the lead consultant keep the matrix. */
const EDITOR_PARTY_TYPES: readonly PartyType[] = ['main_contractor', 'lead_consultant'];

export interface ResponsibilityStanding {
  /** Client side, consultant side or main contractor: every row. */
  readonly oversees: boolean;
  readonly mayEdit: boolean;
}

export interface ResponsibilityPage {
  readonly items: readonly ResponsibilityRow[];
  readonly next: { readonly createdAt: Date; readonly id: string } | null;
}

export interface ResponsibilityServiceDependencies {
  readonly repository: ResponsibilityRepository;
  readonly moneyGuard: MoneyGuard;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Pick<PinoLogger, 'info'>;
}

/**
 * The responsibility matrix (design `docs/design/responsibility-matrix.md`). Every method runs in
 * the caller's scoped transaction; the permission is checked by the route, the party here.
 */
export class ResponsibilityService extends ResponsibilityResolver {
  constructor(private readonly deps: ResponsibilityServiceDependencies) {
    super();
  }

  /** `404` for a company with no login appointment on the project. */
  async standing(
    tx: TenantTransaction,
    { principal, projectId }: ResponsibilityViewer,
  ): Promise<ResponsibilityStanding> {
    const all = await this.deps.repository.appointments(tx, projectId, principal.orgId);
    const appointments = all.filter((one) => one.accessMode === 'user');
    if (appointments.length === 0) throw rowNotFound();
    // A suspended appointment never adds reach to a company that is active in another one.
    const active = appointments.filter((one) => one.status === 'active');
    const counted = active.length > 0 ? active : appointments;
    return {
      oversees: counted.some((one) => BLOCKER_OVERSIGHT_PARTY_TYPES.includes(one.partyType)),
      mayEdit: active.some((one) => EDITOR_PARTY_TYPES.includes(one.partyType)),
    };
  }

  /** Also asked before a stored answer is replayed. */
  async assertMayEdit(tx: TenantTransaction, viewer: ResponsibilityViewer): Promise<void> {
    if (!(await this.standing(tx, viewer)).mayEdit) throw responsibilityForbidden();
  }

  async list(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    filter: RowFilter,
  ): Promise<ResponsibilityPage> {
    const only = await this.reach(tx, viewer);
    const rows = await this.deps.repository.list(tx, viewer.projectId, only, filter);
    const items = rows.slice(0, filter.limit);
    const last = items.at(-1);
    return {
      items,
      next:
        rows.length > filter.limit && last !== undefined
          ? { createdAt: last.createdAt, id: last.id }
          : null,
    };
  }

  /** For a screen that asks before a raise. Only the parties that see every row may ask. */
  async suggest(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    query: ResolveQuery,
  ): Promise<Resolution> {
    if (!(await this.standing(tx, viewer)).oversees) throw responsibilityForbidden();
    await this.requireKnown(tx, viewer.projectId, query);
    return this.resolve(tx, viewer.projectId, query);
  }

  /** `404` for a query id that names nothing, rather than an answer for the whole project. */
  private async requireKnown(
    tx: TenantTransaction,
    projectId: string,
    { tradeId, wbsNodeId, lbsNodeId }: ResolveQuery,
  ): Promise<void> {
    const { repository } = this.deps;
    const known = [
      tradeId === undefined || (await repository.isActiveTrade(tx, tradeId)),
      wbsNodeId === undefined || (await repository.wbsNode(tx, projectId, wbsNodeId)) !== null,
      lbsNodeId === undefined || (await repository.locationPath(tx, projectId, lbsNodeId)) !== null,
    ];
    if (known.includes(false)) throw rowNotFound();
  }

  async resolve(
    tx: TenantTransaction,
    projectId: string,
    query: ResolveQuery,
  ): Promise<Resolution> {
    const { repository } = this.deps;
    const node =
      query.wbsNodeId === undefined
        ? null
        : await repository.wbsNode(tx, projectId, query.wbsNodeId);
    const lbsPath =
      query.lbsNodeId === undefined
        ? null
        : await repository.locationPath(tx, projectId, query.lbsNodeId);
    const rows = await repository.candidates(tx, projectId, query.kind);
    return rank(rows, {
      tradeId: query.tradeId,
      wbsPath: node?.path,
      lbsPath: lbsPath ?? undefined,
    });
  }

  async create(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    input: NewResponsibility,
  ): Promise<ResponsibilityRow> {
    await this.assertMayEdit(tx, viewer);
    this.deps.moneyGuard.checkAll({ note: input.note });
    await this.checkScope(tx, viewer.projectId, input);
    await this.checkParticipant(tx, viewer.projectId, input.responsibleParticipantId);
    const { principal, projectId } = viewer;
    const now = this.deps.clock.now();
    const id = await this.guarded(() =>
      this.deps.repository.insert(tx, {
        tenantId: principal.tenantId,
        projectId,
        ownerOrgId: principal.orgId,
        kind: input.kind,
        tradeId: input.tradeId ?? null,
        wbsNodeId: input.wbsNodeId ?? null,
        lbsNodeId: input.lbsNodeId ?? null,
        responsibleParticipantId: input.responsibleParticipantId,
        note: input.note ?? null,
        createdBy: principal.userId,
        updatedBy: principal.userId,
        createdAt: now,
        updatedAt: now,
      }),
    );
    return this.record(tx, viewer, 'responsibility.row_created', id);
  }

  async change(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    id: string,
    { expectedRowVersion, ...change }: ResponsibilityChange & { expectedRowVersion: number },
  ): Promise<ResponsibilityRow> {
    await this.assertMayEdit(tx, viewer);
    const before = await this.requireActive(tx, viewer, id);
    this.deps.moneyGuard.checkAll({ note: change.note ?? undefined });
    if (change.responsibleParticipantId !== undefined) {
      await this.checkParticipant(tx, viewer.projectId, change.responsibleParticipantId);
    }
    await this.deps.repository.update(tx, id, expectedRowVersion, {
      ...(change.responsibleParticipantId === undefined
        ? {}
        : { responsibleParticipantId: change.responsibleParticipantId }),
      ...(change.note === undefined ? {} : { note: change.note }),
      ...this.stamp(viewer),
    });
    return this.record(tx, viewer, 'responsibility.row_changed', id, before);
  }

  async retire(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    id: string,
    { reason, expectedRowVersion }: { reason: string; expectedRowVersion: number },
  ): Promise<ResponsibilityRow> {
    await this.assertMayEdit(tx, viewer);
    const before = await this.requireActive(tx, viewer, id);
    this.deps.moneyGuard.checkAll({ reason });
    await this.deps.repository.update(tx, id, expectedRowVersion, {
      status: 'retired',
      retiredReason: reason,
      ...this.stamp(viewer),
    });
    return this.record(tx, viewer, 'responsibility.row_retired', id, before);
  }

  /** `null`: every row. Else the only company whose rows the caller reads. */
  private async reach(tx: TenantTransaction, viewer: ResponsibilityViewer): Promise<string | null> {
    return (await this.standing(tx, viewer)).oversees ? null : viewer.principal.orgId;
  }

  private stamp({ principal }: ResponsibilityViewer) {
    return { updatedBy: principal.userId, updatedAt: this.deps.clock.now() };
  }

  private async requireActive(
    tx: TenantTransaction,
    viewer: ResponsibilityViewer,
    id: string,
  ): Promise<ResponsibilityRow> {
    const row = await this.deps.repository.findById(tx, viewer.projectId, null, id);
    if (row === null) throw rowNotFound();
    if (row.status !== 'active') throw rowRetired();
    return row;
  }

  private async checkScope(
    tx: TenantTransaction,
    projectId: string,
    { tradeId, wbsNodeId, lbsNodeId }: NewResponsibility,
  ): Promise<void> {
    const { repository } = this.deps;
    if (tradeId !== undefined && !(await repository.isActiveTrade(tx, tradeId))) {
      throw responsibilityReferenceInvalid('tradeId');
    }
    if (wbsNodeId !== undefined) {
      const node = await repository.wbsNode(tx, projectId, wbsNodeId);
      if (node?.nodeType !== 'package') throw responsibilityReferenceInvalid('wbsNodeId');
    }
    if (
      lbsNodeId !== undefined &&
      (await repository.locationPath(tx, projectId, lbsNodeId)) === null
    ) {
      throw responsibilityReferenceInvalid('lbsNodeId');
    }
  }

  private async checkParticipant(
    tx: TenantTransaction,
    projectId: string,
    participantId: string,
  ): Promise<void> {
    if (!(await this.deps.repository.isActiveParticipant(tx, projectId, participantId))) {
      throw responsibilityReferenceInvalid('responsibleParticipantId');
    }
  }

  private async guarded<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error, 'responsibility_rows_scope_uq')) throw scopeTaken();
      throw error;
    }
  }

  /** Audits the row as stored and returns it. The note is hashed by the audit chain, never logged. */
  private async record(
    tx: TenantTransaction,
    { principal, projectId }: ResponsibilityViewer,
    action:
      'responsibility.row_created' | 'responsibility.row_changed' | 'responsibility.row_retired',
    id: string,
    before?: ResponsibilityRow,
  ): Promise<ResponsibilityRow> {
    const row = await this.deps.repository.findById(tx, projectId, null, id);
    if (row === null) throw new Error('A written responsibility row could not be read back.');
    const { kind } = row;
    const audited = ({ status, responsibleOrgId, note }: ResponsibilityRow) => ({
      kind,
      status,
      responsibleOrgId,
      note,
    });
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: 'responsibility_row',
      recordId: id,
      ...(before === undefined ? {} : { before: audited(before) }),
      after: audited(row),
    });
    this.deps.logger.info({ projectId, rowId: id, kind, action }, 'Responsibility matrix changed');
    return row;
  }
}
