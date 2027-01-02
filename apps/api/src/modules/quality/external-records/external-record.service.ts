/** Recording what an outside body issued, and reading it (design 04 §2.5). */
import type {
  CreateExternalRecordRequest,
  ExternalRecord,
  ExternalRecordKind,
  PutExternalRecordRequest,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { randomUUID } from 'node:crypto';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { InstantPosition } from '../../../platform/http/cursor/instant-position.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import { visibilityOf } from '../inspections/inspection.access.js';
import { projectNodes } from '../inspections/inspection.names.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { QualityNumbering } from '../quality.numbering.js';
import { assertStageTakesRecords, mayRecord } from './external-record.access.js';
import {
  externalRecordForbidden,
  externalRecordNotFound,
  externalReferenceInvalid,
} from './external-record.errors.js';
import type { ExternalRecordRepository, ExternalRecordRow } from './external-record.repository.js';

export const EXTERNAL_RECORD_TYPE = 'external_record';

export interface ExternalRecordCaller {
  readonly principal: Principal;
  readonly projectId: string;
}

export interface ExternalRecordDependencies {
  readonly repository: ExternalRecordRepository;
  readonly inspections: Pick<InspectionRepository, 'find'>;
  readonly numbering: QualityNumbering;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

type Fields = PutExternalRecordRequest;

const valuesOf = (input: Fields) => ({
  issuerName: input.issuerName,
  referenceNo: input.referenceNo ?? null,
  issuedOn: input.issuedOn,
  outcome: input.outcome,
  requestId: input.inspectionRequestId ?? null,
  wbsNodeId: input.wbsNodeId ?? null,
  locationNodeId: input.locationNodeId ?? null,
  handoverPrerequisite: input.handoverPrerequisite,
});

export class ExternalRecordService {
  constructor(private readonly deps: ExternalRecordDependencies) {}

  async assertMayRecord(
    tx: TenantTransaction,
    { principal, projectId }: ExternalRecordCaller,
    kind: ExternalRecordKind,
  ): Promise<void> {
    if (!(await mayRecord(tx, principal, projectId, kind))) throw externalRecordForbidden();
    await assertStageTakesRecords(tx, principal, projectId);
  }

  async get(
    tx: TenantTransaction,
    caller: ExternalRecordCaller,
    id: string,
  ): Promise<ExternalRecord> {
    return this.view(tx, caller, await this.found(tx, caller, id));
  }

  async list(
    tx: TenantTransaction,
    caller: ExternalRecordCaller,
    filter: Parameters<ExternalRecordRepository['list']>[2],
    limit: number,
  ): Promise<{ items: ExternalRecord[]; next: InstantPosition | null }> {
    const rows = await this.deps.repository.list(tx, caller.projectId, filter, limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    const items: ExternalRecord[] = [];
    for (const { row } of shown) items.push(await this.view(tx, caller, row));
    const next = rows.length > limit && last ? { at: last.at, id: last.row.id } : null;
    return { items, next };
  }

  async create(
    tx: TenantTransaction,
    caller: ExternalRecordCaller,
    input: CreateExternalRecordRequest,
  ): Promise<string> {
    const { principal, projectId } = caller;
    await this.assertMayRecord(tx, caller, input.recordKind);
    await this.assertReferences(tx, caller, input);
    const id = randomUUID();
    const { formatted: ref } = await this.deps.numbering.allocate(tx, projectId, 'xir');
    const at = this.deps.clock.now();
    await this.deps.repository.insert(tx, {
      ...valuesOf(input),
      id,
      tenantId: principal.tenantId,
      projectId,
      ref,
      recordKind: input.recordKind,
      ownerOrgId: principal.orgId,
      createdBy: principal.userId,
      updatedBy: principal.userId,
      createdAt: at,
      updatedAt: at,
    });
    await this.audit(tx, caller, id, 'external_record.created', { ref });
    return id;
  }

  async replace(
    tx: TenantTransaction,
    caller: ExternalRecordCaller,
    change: { readonly id: string; readonly expectedRowVersion: number },
    input: PutExternalRecordRequest,
  ): Promise<void> {
    const { principal } = caller;
    const row = await this.found(tx, caller, change.id, { lock: true });
    if (row.ownerOrgId !== principal.orgId) throw externalRecordForbidden();
    await this.assertMayRecord(tx, caller, row.recordKind as ExternalRecordKind);
    assertRowVersionMatches(row.rowVersion, change.expectedRowVersion);
    await this.assertReferences(tx, caller, input);
    await this.deps.repository.update(tx, row.id, {
      ...valuesOf(input),
      updatedBy: principal.userId,
      updatedAt: this.deps.clock.now(),
    });
    await this.audit(tx, caller, row.id, 'external_record.edited', { outcome: input.outcome });
  }

  private async found(
    tx: TenantTransaction,
    { projectId }: ExternalRecordCaller,
    id: string,
    options: { readonly lock?: boolean } = {},
  ): Promise<ExternalRecordRow> {
    const row = await this.deps.repository.find(tx, id, options);
    if (row?.projectId !== projectId) throw externalRecordNotFound();
    return row;
  }

  /** What is named must be live and the caller's to see; no text may carry a price. */
  private async assertReferences(
    tx: TenantTransaction,
    { principal, projectId }: ExternalRecordCaller,
    input: Fields,
  ): Promise<void> {
    this.deps.moneyGuard.checkAll({
      issuerName: input.issuerName,
      referenceNo: input.referenceNo,
    });
    const { inspectionRequestId, wbsNodeId, locationNodeId } = input;
    if (inspectionRequestId !== undefined) {
      const request = await this.deps.inspections.find(tx, inspectionRequestId);
      const usable =
        request?.projectId === projectId &&
        visibilityOf(principal, projectId, request) !== 'hidden';
      if (!usable) throw externalReferenceInvalid('inspectionRequestId');
    }
    const nodes = await projectNodes(tx, projectId);
    const names = (list: typeof nodes.locations, id: string | undefined) =>
      id === undefined || list.some((one) => one.isNamable && one.node.id === id);
    if (!names(nodes.workPackages, wbsNodeId)) throw externalReferenceInvalid('wbsNodeId');
    if (!names(nodes.locations, locationNodeId)) {
      throw externalReferenceInvalid('locationNodeId');
    }
  }

  private async view(
    tx: TenantTransaction,
    { principal, projectId }: ExternalRecordCaller,
    row: ExternalRecordRow,
  ): Promise<ExternalRecord> {
    const kind = row.recordKind as ExternalRecordKind;
    return {
      id: row.id,
      ref: row.ref,
      recordKind: kind,
      issuerName: row.issuerName,
      referenceNo: row.referenceNo,
      issuedOn: row.issuedOn,
      outcome: row.outcome as ExternalRecord['outcome'],
      inspectionRequestId: row.requestId,
      wbsNodeId: row.wbsNodeId,
      locationNodeId: row.locationNodeId,
      handoverPrerequisite: row.handoverPrerequisite,
      ownerOrgId: row.ownerOrgId,
      rowVersion: row.rowVersion,
      canEdit:
        row.ownerOrgId === principal.orgId && (await mayRecord(tx, principal, projectId, kind)),
    };
  }

  private async audit(
    tx: TenantTransaction,
    { principal }: ExternalRecordCaller,
    id: string,
    action: string,
    after: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action,
      recordType: EXTERNAL_RECORD_TYPE,
      recordId: id,
      after,
    });
  }
}
