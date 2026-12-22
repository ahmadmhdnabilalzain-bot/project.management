import { Inject, Injectable } from '@nestjs/common';
import type { RequirementChangeKind } from '@pm/contracts';
import { asc, eq, gt } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { isCheckViolation, isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Outbox } from '../../platform/events/outbox.js';
import { IdempotencyService, type IdempotentRequest } from '../../platform/idempotency/index.js';
import type { Caller } from './caller.js';
import { SEED_CATALOGUE } from './catalogue.js';
import { decodeCursor, pageOf } from './cursor.js';
import {
  lockMatrixScopes,
  type MatrixScope,
  recordMatrixChanges,
  scopeOf,
} from './matrix-version.js';
import type {
  CreateRequirement,
  ListRequirementsQuery,
  PatchRequirement,
  RequirementListResponse,
  RequirementResponse,
  RequirementWriteResponse,
} from './staff-documents.contract.js';
import { changeKindOf, differs } from './requirement-changes.js';
import {
  notFound,
  referenceInvalid,
  requirementDuplicate,
  requirementLocked,
  typeNotApplicable,
} from './staff-documents.errors.js';
import { documentRequirements, documentTypes, staffRoles } from './staff-documents.schema.js';

type RequirementRow = typeof documentRequirements.$inferSelect;

const HTTP_CREATED = 201;
const LAW_LOCK = 'document_requirement_law_locked';
const DUPLICATES = [
  'document_requirement_active_role_unique',
  'document_requirement_active_baseline_unique',
];
const cursorKey = z.tuple([z.uuid()]);

const toResponse = (row: RequirementRow): RequirementResponse => ({
  id: row.id,
  staffRoleId: row.staffRoleId,
  documentTypeId: row.documentTypeId,
  origin: row.origin as RequirementResponse['origin'],
  severity: row.severity as RequirementResponse['severity'],
  basis: row.basis as RequirementResponse['basis'],
  emirateProfile: row.emirateProfile as RequirementResponse['emirateProfile'],
  appliesToRegime: row.appliesToRegime as RequirementResponse['appliesToRegime'],
  active: row.active,
  sourceRef: row.sourceRef,
  note: row.note,
  rowVersion: row.rowVersion,
});

/** Translates the two refusals the database owns. Anything else keeps propagating. */
function asRuleError(error: unknown): unknown {
  if (isCheckViolation(error, LAW_LOCK)) return requirementLocked(error);
  if (DUPLICATES.some((name) => isUniqueViolation(error, name))) {
    return requirementDuplicate(error);
  }
  return error;
}

/**
 * The required-documents matrix (design sections 2.3, 4.6 and 8.2). Every write is one
 * transaction: version lock, row, audit entry, and, when statuses depend on it, the new version of
 * the row's scope and the event EV-S7. The database refuses to relax a row that states a law.
 */
@Injectable()
export class RequirementService {
  private readonly outbox = new Outbox();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(RequirementService.name) private readonly logger: PinoLogger,
  ) {}

  async list(caller: Caller, query: ListRequirementsQuery): Promise<RequirementListResponse> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorKey);
    const rows = await this.database.withTenant(caller.tenantId, (tx) =>
      tx
        .select()
        .from(documentRequirements)
        .where(after === undefined ? undefined : gt(documentRequirements.id, after[0]))
        .orderBy(asc(documentRequirements.id))
        .limit(query.limit + 1),
    );
    const { data, page } = pageOf(rows, query.limit, (row) => [row.id]);
    return { data: data.map(toResponse), page };
  }

  /** Creates a tenant row once per idempotency key. */
  async create(
    caller: Caller,
    request: IdempotentRequest,
    input: CreateRequirement,
  ): Promise<RequirementWriteResponse> {
    const { response, replayed } = await this.idempotency.execute(request, async (tx) => {
      const body = await this.add(tx, caller, input);
      return { status: HTTP_CREATED, headers: { 'content-type': 'application/json' }, body };
    });
    const created = response.body as RequirementWriteResponse;
    if (!replayed) {
      this.logger.info({ requirementId: created.id }, 'Document requirement added');
    }
    return created;
  }

  /** `PATCH`, and `DELETE` as `{ active: false }`: nothing is ever deleted. */
  async update(
    caller: Caller,
    requirementId: string,
    expected: number,
    patch: PatchRequirement,
  ): Promise<RequirementWriteResponse> {
    const result = await this.database.withTenant<RequirementWriteResponse>(
      caller.tenantId,
      async (tx) => {
        // The role and the type of a row never change, so its scope is read before any lock.
        const scope = await this.scopeOfRow(tx, requirementId);
        await lockMatrixScopes(tx, caller.tenantId, [scope]);
        const before = await this.lockRow(tx, requirementId);
        assertRowVersionMatches(expected, before.rowVersion);
        if (!differs(before, patch)) return toResponse(before);
        const active = patch.active ?? before.active;
        if (active && (!before.active || patch.appliesToRegime !== undefined)) {
          await this.applicableType(tx, before.documentTypeId, before.staffRoleId, {
            appliesToRegime: patch.appliesToRegime ?? before.appliesToRegime,
          });
        }
        const after = await this.write(tx, caller, before, patch);
        const changeKind = changeKindOf(before, after);
        await this.record(tx, caller, changeKind ?? 'annotated', after, before);
        if (changeKind === null) return toResponse(after);
        await this.publish(tx, caller, after, changeKind, scope);
        return { ...toResponse(after), reevaluation: { state: 'queued' as const } };
      },
    );
    this.logger.info(
      { requirementId, rowVersion: result.rowVersion, queued: result.reevaluation !== undefined },
      'Document requirement written',
    );
    return result;
  }

  private async add(
    tx: TenantTransaction,
    caller: Caller,
    input: CreateRequirement,
  ): Promise<RequirementWriteResponse> {
    if (input.staffRoleId !== null) {
      await this.assertRole(tx, input.staffRoleId);
    }
    const subjectKind = await this.subjectKindOf(tx, input.documentTypeId);
    const scope = scopeOf(input.staffRoleId, subjectKind);
    await lockMatrixScopes(tx, caller.tenantId, [scope]);
    await this.applicableType(tx, input.documentTypeId, input.staffRoleId, input);
    let row: RequirementRow | undefined;
    try {
      [row] = await tx
        .insert(documentRequirements)
        .values({
          ...input,
          tenantId: caller.tenantId,
          origin: 'tenant',
          catalogueVersion: SEED_CATALOGUE.catalogueVersion,
          createdBy: caller.userId,
          updatedBy: caller.userId,
        })
        .returning();
    } catch (error) {
      throw asRuleError(error);
    }
    if (row === undefined) throw new Error('An insert returned no requirement row.');
    await this.record(tx, caller, 'added', row, undefined);
    await this.publish(tx, caller, row, 'added', scope);
    return { ...toResponse(row), reevaluation: { state: 'queued' } };
  }

  private async write(
    tx: TenantTransaction,
    caller: Caller,
    before: RequirementRow,
    patch: PatchRequirement,
  ): Promise<RequirementRow> {
    try {
      const [after] = await tx
        .update(documentRequirements)
        .set({ ...patch, updatedAt: new Date(), updatedBy: caller.userId })
        .where(eq(documentRequirements.id, before.id))
        .returning();
      if (after === undefined) throw notFound();
      return after;
    } catch (error) {
      throw asRuleError(error);
    }
  }

  private async publish(
    tx: TenantTransaction,
    caller: Caller,
    row: RequirementRow,
    changeKind: RequirementChangeKind,
    scope: MatrixScope,
  ): Promise<void> {
    await recordMatrixChanges(
      tx,
      this.outbox,
      caller.tenantId,
      { type: 'user', id: caller.userId },
      [
        {
          requirementId: row.id,
          rowVersion: row.rowVersion,
          staffRoleId: row.staffRoleId,
          documentTypeId: row.documentTypeId,
          changeKind,
          scope,
        },
      ],
    );
  }

  private async assertRole(tx: TenantTransaction, staffRoleId: string): Promise<void> {
    const rows = await tx
      .select({ id: staffRoles.id })
      .from(staffRoles)
      .where(eq(staffRoles.id, staffRoleId));
    if (rows.length === 0) throw referenceInvalid('staffRoleId');
  }

  private async subjectKindOf(tx: TenantTransaction, documentTypeId: string): Promise<string> {
    const [type] = await tx
      .select({ subjectKind: documentTypes.subjectKind })
      .from(documentTypes)
      .where(eq(documentTypes.id, documentTypeId));
    if (type === undefined) throw referenceInvalid('documentTypeId');
    return type.subjectKind;
  }

  /**
   * The type must apply to the row's subject and be active. `FOR SHARE` holds the type until
   * commit, so it cannot be deactivated while a row that needs it is being written.
   */
  private async applicableType(
    tx: TenantTransaction,
    documentTypeId: string,
    staffRoleId: string | null,
    row: { readonly appliesToRegime?: string | undefined },
  ): Promise<void> {
    const [type] = await tx
      .select({ subjectKind: documentTypes.subjectKind, active: documentTypes.active })
      .from(documentTypes)
      .where(eq(documentTypes.id, documentTypeId))
      .for('share');
    if (type === undefined) throw referenceInvalid('documentTypeId');
    if (!type.active) {
      throw typeNotApplicable('The document type is deactivated.');
    }
    if (type.subjectKind !== 'company') return;
    if (staffRoleId !== null || (row.appliesToRegime ?? 'any') !== 'any') {
      throw typeNotApplicable('A company document belongs to no staff role and no nationality.');
    }
  }

  private async scopeOfRow(tx: TenantTransaction, requirementId: string): Promise<MatrixScope> {
    const [row] = await tx
      .select({
        staffRoleId: documentRequirements.staffRoleId,
        subjectKind: documentTypes.subjectKind,
      })
      .from(documentRequirements)
      .innerJoin(documentTypes, eq(documentTypes.id, documentRequirements.documentTypeId))
      .where(eq(documentRequirements.id, requirementId));
    if (row === undefined) throw notFound();
    return scopeOf(row.staffRoleId, row.subjectKind);
  }

  private async lockRow(tx: TenantTransaction, requirementId: string): Promise<RequirementRow> {
    const [row] = await tx
      .select()
      .from(documentRequirements)
      .where(eq(documentRequirements.id, requirementId))
      .for('update');
    if (row === undefined) throw notFound();
    return row;
  }

  /** Design section 2.3: ids, the kind of change and hashes of the row, never a value. */
  private async record(
    tx: TenantTransaction,
    caller: Caller,
    changeKind: RequirementChangeKind | 'annotated',
    after: RequirementRow,
    before: RequirementRow | undefined,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action: `compliance.requirement_changed.${changeKind}`,
      recordType: 'document_requirement',
      recordId: after.id,
      ...(before === undefined ? {} : { before: toResponse(before) }),
      after: toResponse(after),
    });
  }
}
