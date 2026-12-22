import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { isUniqueViolation } from '../../platform/database/pg-errors.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { IdempotencyService, type IdempotentRequest } from '../../platform/idempotency/index.js';
import type { Caller } from './caller.js';
import { SEED_CATALOGUE } from './catalogue.js';
import { decodeCursor, pageOf } from './cursor.js';
import {
  type CreateDocumentType,
  type DocumentTypeListResponse,
  type DocumentTypeResponse,
  type ListDocumentTypesQuery,
  lockedFieldsIn,
  type PatchDocumentType,
} from './staff-documents.contract.js';
import { notFound, typeCodeDuplicate, typeLocked } from './staff-documents.errors.js';
import { documentRequirements, documentTypes } from './staff-documents.schema.js';

type TypeRow = typeof documentTypes.$inferSelect;

const HTTP_CREATED = 201;
const CODE_UNIQUE = 'document_type_tenant_code_unique';
const cursorKey = z.tuple([z.string()]);

const toResponse = (row: TypeRow): DocumentTypeResponse => ({
  id: row.id,
  code: row.code,
  nameEn: row.nameEn,
  nameAr: row.nameAr,
  origin: row.origin as DocumentTypeResponse['origin'],
  subjectKind: row.subjectKind as DocumentTypeResponse['subjectKind'],
  domain: row.domain as DocumentTypeResponse['domain'],
  statusCategory: row.statusCategory as DocumentTypeResponse['statusCategory'],
  sensitivity: row.sensitivity as DocumentTypeResponse['sensitivity'],
  health: row.health,
  hasNumber: row.hasNumber,
  numberRequired: row.numberRequired,
  hasExpiry: row.hasExpiry,
  expirySource: row.expirySource,
  externalOwner: row.externalOwner,
  defaultAlertOffsetsDays: row.defaultAlertOffsetsDays,
  alertAudience: row.alertAudience,
  emirateProfile: row.emirateProfile as DocumentTypeResponse['emirateProfile'],
  legalBasis: row.legalBasis as DocumentTypeResponse['legalBasis'],
  sourceRef: row.sourceRef,
  active: row.active,
  rowVersion: row.rowVersion,
});

/** The tenant's document types: the seeded catalogue and the tenant's own additions. */
@Injectable()
export class DocumentTypeService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(DocumentTypeService.name) private readonly logger: PinoLogger,
  ) {}

  async list(caller: Caller, query: ListDocumentTypesQuery): Promise<DocumentTypeListResponse> {
    const after = query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorKey);
    const filters = [
      after === undefined ? undefined : gt(documentTypes.code, after[0]),
      query.subjectKind === undefined
        ? undefined
        : eq(documentTypes.subjectKind, query.subjectKind),
      query.domain === undefined ? undefined : eq(documentTypes.domain, query.domain),
      query.active === undefined ? undefined : eq(documentTypes.active, query.active === 'true'),
    ];
    const rows = await this.database.withTenant(caller.tenantId, (tx) =>
      tx
        .select()
        .from(documentTypes)
        .where(and(...filters))
        .orderBy(asc(documentTypes.code))
        .limit(query.limit + 1),
    );
    const { data, page } = pageOf(rows, query.limit, (row) => [row.code]);
    return { data: data.map(toResponse), page };
  }

  /** Creates a tenant type once per idempotency key. */
  async create(
    caller: Caller,
    request: IdempotentRequest,
    input: CreateDocumentType,
  ): Promise<DocumentTypeResponse> {
    const { response, replayed } = await this.idempotency.execute(request, async (tx) => {
      const row = await this.insert(tx, caller, input);
      await this.record(tx, caller, 'compliance.document_type_created', row, undefined);
      return {
        status: HTTP_CREATED,
        headers: { 'content-type': 'application/json' },
        body: toResponse(row),
      };
    });
    const created = response.body as DocumentTypeResponse;
    if (!replayed) {
      this.logger.info({ documentTypeId: created.id }, 'Document type created');
    }
    return created;
  }

  async update(
    caller: Caller,
    documentTypeId: string,
    expected: number,
    patch: PatchDocumentType,
  ): Promise<DocumentTypeResponse> {
    const row = await this.database.withTenant(caller.tenantId, async (tx) => {
      const before = await this.lock(tx, documentTypeId);
      assertRowVersionMatches(expected, before.rowVersion);
      const locked = lockedFieldsIn(patch);
      if (locked.length > 0) {
        throw typeLocked(`These fields of a document type cannot change: ${locked.join(', ')}.`);
      }
      if (patch.active === false) {
        await this.assertUnused(tx, documentTypeId);
      }
      const [after] = await tx
        .update(documentTypes)
        .set({
          nameEn: patch.nameEn,
          nameAr: patch.nameAr,
          defaultAlertOffsetsDays: patch.defaultAlertOffsetsDays,
          alertAudience: patch.alertAudience,
          active: patch.active,
          updatedAt: new Date(),
          updatedBy: caller.userId,
        })
        .where(eq(documentTypes.id, documentTypeId))
        .returning();
      if (after === undefined) throw notFound();
      await this.record(tx, caller, 'compliance.document_type_changed', after, before);
      return after;
    });
    this.logger.info({ documentTypeId, rowVersion: row.rowVersion }, 'Document type changed');
    return toResponse(row);
  }

  private async insert(
    tx: TenantTransaction,
    caller: Caller,
    input: CreateDocumentType,
  ): Promise<TypeRow> {
    try {
      const [row] = await tx
        .insert(documentTypes)
        .values({
          ...input,
          tenantId: caller.tenantId,
          origin: 'tenant',
          catalogueVersion: SEED_CATALOGUE.catalogueVersion,
          expirySource: 'own',
          createdBy: caller.userId,
          updatedBy: caller.userId,
        })
        .returning();
      if (row === undefined) throw new Error('An insert returned no document type row.');
      return row;
    } catch (error) {
      if (isUniqueViolation(error, CODE_UNIQUE)) throw typeCodeDuplicate(error);
      throw error;
    }
  }

  /** The row lock that orders a deactivation against a new requirement for the same type. */
  private async lock(tx: TenantTransaction, documentTypeId: string): Promise<TypeRow> {
    const [row] = await tx
      .select()
      .from(documentTypes)
      .where(eq(documentTypes.id, documentTypeId))
      .for('update');
    if (row === undefined) throw notFound();
    return row;
  }

  private async assertUnused(tx: TenantTransaction, documentTypeId: string): Promise<void> {
    const used = await tx
      .select({ id: documentRequirements.id })
      .from(documentRequirements)
      .where(
        and(
          eq(documentRequirements.documentTypeId, documentTypeId),
          eq(documentRequirements.active, true),
        ),
      )
      .limit(1);
    if (used.length > 0) {
      throw typeLocked('An active requirement uses this type. Deactivate the requirement first.');
    }
  }

  private async record(
    tx: TenantTransaction,
    caller: Caller,
    action: string,
    after: TypeRow,
    before: TypeRow | undefined,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: caller.userId,
      action,
      recordType: 'document_type',
      recordId: after.id,
      ...(before === undefined ? {} : { before: toResponse(before) }),
      after: toResponse(after),
    });
  }
}
