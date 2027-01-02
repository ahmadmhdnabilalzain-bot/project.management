import { requestPrivateCheck } from '../../platform/documents/jobs/request-private-check.js';
import { Outbox } from '../../platform/events/outbox.js';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, companyScope } from './company-actor.js';
import { companyDocuments } from './company-document.schema.js';
import { assertCompanyCurrent } from './company-currency.js';
import { decodeCursor, pageOf } from './cursor.js';
import { answeringRefusals, stateInvalid } from './document-refusals.js';
import {
  type CompanyDocumentList,
  type CompanyDocumentResponse,
  type CreateCompanyDocument,
  type ListCompanyDocumentsQuery,
  type PatchCompanyDocument,
  type RenewCompanyDocument,
  recordParamSchema,
} from '@pm/contracts';
import { notFound, referenceInvalid, typeNotApplicable } from './staff-documents.errors.js';
import { documentTypes } from './staff-documents.schema.js';
import type { DocumentState } from '@pm/contracts';

type Row = typeof companyDocuments.$inferSelect;
interface Found {
  readonly row: Row;
  readonly typeCode: string;
}

const responseOf = ({ row, typeCode }: Found): CompanyDocumentResponse => ({
  id: row.id,
  companyOrganisationId: row.companyOrgId,
  documentTypeId: row.documentTypeId,
  typeCode,
  state: row.state as DocumentState,
  supersedesId: row.supersedesId,
  projectId: row.scopeProjectId,
  referenceNo: row.referenceNo,
  issuer: row.issuer,
  issueDate: row.issueDate,
  expiryDate: row.expiryDate,
  submittedAt: row.submittedAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
});

const columnsOf = ({ projectId, ...fields }: PatchCompanyDocument) => ({
  ...fields,
  ...(projectId === undefined ? {} : { scopeProjectId: projectId }),
});

/**
 * A company's own documents. Every statement runs in the company's scope, so another company's row
 * is not there. The database keeps the life cycle; reference numbers appear in no log or audit line.
 */
@Injectable()
export class CompanyDocumentService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Outbox) private readonly outbox: Outbox,
    @InjectPinoLogger(CompanyDocumentService.name) private readonly logger: PinoLogger,
  ) {}

  async list(actor: CompanyActor, query: ListCompanyDocumentsQuery): Promise<CompanyDocumentList> {
    const after =
      query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorShape)[0];
    const rows = await this.database.withScope(companyScope(actor), (tx) =>
      tx
        .select({ row: companyDocuments, typeCode: documentTypes.code })
        .from(companyDocuments)
        .innerJoin(documentTypes, eq(documentTypes.id, companyDocuments.documentTypeId))
        .where(
          and(
            isNull(companyDocuments.deletedAt),
            after === undefined ? undefined : gt(companyDocuments.id, after),
            query.companyOrganisationId === undefined
              ? undefined
              : eq(companyDocuments.companyOrgId, query.companyOrganisationId),
            query.state === undefined ? undefined : eq(companyDocuments.state, query.state),
            query.typeCode === undefined ? undefined : eq(documentTypes.code, query.typeCode),
          ),
        )
        .orderBy(asc(companyDocuments.id))
        .limit(query.limit + 1),
    );
    const { data, page } = pageOf(rows, query.limit, ({ row }) => [row.id]);
    return { data: data.map(responseOf), page };
  }

  async get(actor: CompanyActor, documentId: string): Promise<CompanyDocumentResponse> {
    return responseOf(
      await this.database.withScope(companyScope(actor), (tx) => this.find(tx, documentId)),
    );
  }

  async createIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    input: CreateCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    const [type] = await tx
      .select()
      .from(documentTypes)
      .where(eq(documentTypes.id, input.documentTypeId));
    if (type === undefined) throw referenceInvalid('documentTypeId');
    if (type.subjectKind !== 'company' || type.expirySource === 'external') {
      throw typeNotApplicable('This type is not a company document.');
    }
    const { companyOrganisationId, documentTypeId, submit, ...fields } = input;
    const draft = await this.insert(tx, actor, {
      ...columnsOf(fields),
      companyOrgId: companyOrganisationId ?? actor.orgId,
      documentTypeId,
      expirySource: type.expirySource,
    });
    return this.submittedIf(tx, actor, draft, submit);
  }

  /** A new draft of the same company, type and project, while the source stays current. */
  async renewIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
    input: RenewCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    const { row } = await this.find(tx, documentId);
    const { submit, ...fields } = input;
    const draft = await this.insert(tx, actor, {
      ...fields,
      companyOrgId: row.companyOrgId,
      documentTypeId: row.documentTypeId,
      expirySource: row.expirySource,
      scopeProjectId: row.scopeProjectId,
      supersedesId: row.id,
    });
    return this.submittedIf(tx, actor, draft, submit);
  }

  private async submittedIf(
    tx: TenantTransaction,
    actor: CompanyActor,
    draft: CompanyDocumentResponse,
    submit: boolean | undefined,
  ): Promise<CompanyDocumentResponse> {
    return submit === true ? this.submitIn(tx, actor, draft.id, draft.rowVersion) : draft;
  }

  async update(
    actor: CompanyActor,
    documentId: string,
    expected: number,
    patch: PatchCompanyDocument,
  ): Promise<CompanyDocumentResponse> {
    return answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        await this.lock(tx, actor, documentId, expected);
        const changed = await this.write(
          tx,
          actor,
          documentId,
          columnsOf(patch),
          'company_document.changed',
        );
        // A changed field is compared with the files again.
        await requestPrivateCheck(tx, this.outbox, {
          orgId: actor.orgId,
          recordType: 'company_document',
          recordId: documentId,
        });
        return changed;
      }),
    );
  }

  async submitIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
    expected: number,
  ): Promise<CompanyDocumentResponse> {
    const before = await this.lock(tx, actor, documentId, expected);
    if (before.state !== 'draft') throw stateInvalid(undefined);
    const submitted = await this.write(
      tx,
      actor,
      documentId,
      { state: 'submitted', submittedBy: actor.userId },
      'company_document.submitted',
    );
    if (submitted.supersedesId !== null) {
      await this.record(tx, actor, 'company_document.superseded', submitted.supersedesId, {
        state: 'superseded',
      });
    }
    return submitted;
  }

  async archiveIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
    expected: number,
  ): Promise<CompanyDocumentResponse> {
    const before = await this.lock(tx, actor, documentId, expected);
    if (before.state !== 'submitted') throw stateInvalid(undefined);
    return this.write(tx, actor, documentId, { state: 'archived' }, 'company_document.archived');
  }

  /** Only a draft is removed: what was submitted is evidence, and stays. */
  async remove(
    actor: CompanyActor,
    documentId: string,
    expected: number,
  ): Promise<{ documentId: string }> {
    return answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        const before = await this.lock(tx, actor, documentId, expected);
        if (before.state !== 'draft') throw stateInvalid(undefined);
        await tx
          .update(companyDocuments)
          .set({
            deletedAt: new Date(),
            updatedAt: new Date(),
            updatedBy: actor.userId,
            rowVersion: before.rowVersion + 1,
          })
          .where(eq(companyDocuments.id, documentId));
        await this.record(tx, actor, 'company_document.removed', documentId, {
          rowVersion: before.rowVersion + 1,
        });
        return { documentId };
      }),
    );
  }

  async recordScanOpened(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
  ): Promise<void> {
    await this.record(tx, actor, 'company_document.scan_opened', documentId, {});
  }

  /** Throws 404 unless the company holds the document. */
  async find(tx: TenantTransaction, documentId: string): Promise<Found> {
    const [found] = await tx
      .select({ row: companyDocuments, typeCode: documentTypes.code })
      .from(companyDocuments)
      .innerJoin(documentTypes, eq(documentTypes.id, companyDocuments.documentTypeId))
      .where(and(eq(companyDocuments.id, documentId), isNull(companyDocuments.deletedAt)));
    if (found === undefined) throw notFound();
    return found;
  }

  private async lock(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
    expected: number,
  ): Promise<Row> {
    const [row] = await tx
      .select()
      .from(companyDocuments)
      .where(and(eq(companyDocuments.id, documentId), isNull(companyDocuments.deletedAt)))
      .for('update');
    if (row === undefined) throw notFound();
    await assertCompanyCurrent(tx, actor, row.companyOrgId);
    assertRowVersionMatches(expected, row.rowVersion);
    return row;
  }

  private async insert(
    tx: TenantTransaction,
    actor: CompanyActor,
    values: Omit<typeof companyDocuments.$inferInsert, 'tenantId' | 'ownerOrgId'>,
  ): Promise<CompanyDocumentResponse> {
    // A company that left is refused here by the database's holder rule.
    const [inserted] = await tx
      .insert(companyDocuments)
      .values({
        ...values,
        tenantId: actor.tenantId,
        ownerOrgId: actor.orgId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: companyDocuments.id });
    if (inserted === undefined) throw new Error('An insert returned no company document row.');
    const created = responseOf(await this.find(tx, inserted.id));
    await this.record(tx, actor, 'company_document.created', created.id, {
      companyOrganisationId: created.companyOrganisationId,
      documentTypeId: created.documentTypeId,
    });
    return created;
  }

  private async write(
    tx: TenantTransaction,
    actor: CompanyActor,
    documentId: string,
    values: Partial<typeof companyDocuments.$inferInsert>,
    action: string,
  ): Promise<CompanyDocumentResponse> {
    const { rowVersion } = (await this.find(tx, documentId)).row;
    await tx
      .update(companyDocuments)
      .set({
        ...values,
        updatedAt: new Date(),
        updatedBy: actor.userId,
        rowVersion: rowVersion + 1,
      })
      .where(eq(companyDocuments.id, documentId));
    const after = responseOf(await this.find(tx, documentId));
    await this.record(tx, actor, action, documentId, {
      state: after.state,
      rowVersion: after.rowVersion,
    });
    return after;
  }

  /** Ids, states and versions only: no number, date or name. */
  private async record(
    tx: TenantTransaction,
    actor: CompanyActor,
    action: string,
    recordId: string,
    after: Record<string, string | number>,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'company_document',
      recordId,
      after,
    });
    this.logger.info({ documentId: recordId, action }, 'Company document written');
  }
}

const cursorShape = recordParamSchema.array().length(1);
