import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { ColumnEncryption } from '../../platform/crypto/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type CompanyActor, companyScope, mayCompany } from './company-actor.js';
import { assertCompanyCurrent } from './company-currency.js';
import { decodeCursor, pageOf } from './cursor.js';
import { type DocumentAction, documentPermission } from './document-access.js';
import {
  assertMayDocument,
  type DocumentRow,
  type Found,
  responseOf,
  selectDocuments,
} from './person-document.reads.js';
import { answeringRefusals, stateInvalid } from './document-refusals.js';
import {
  type CreatePersonDocument,
  type ListPersonDocumentsQuery,
  type PatchPersonDocument,
  type PersonDocumentList,
  type PersonDocumentResponse,
  recordParamSchema,
  type RenewPersonDocument,
} from '@pm/contracts';
import { sealDocumentNumber } from './person-document-number.js';
import { PersonRecordService } from './person-record.service.js';
import { personDocuments } from './person.schema.js';
import { notFound, referenceInvalid, typeNotApplicable } from './staff-documents.errors.js';
import { documentTypes } from './staff-documents.schema.js';
import { DOCUMENT_DOMAINS } from '@pm/contracts';

const cursorShape = recordParamSchema.array().length(1);

/**
 * The documents of the people a company holds. A document is reached only through its person, in
 * the company's scope. The number is sealed before it is stored and never read back here: every
 * answer carries the mask.
 */
@Injectable()
export class PersonDocumentService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(ColumnEncryption) private readonly encryption: ColumnEncryption,
    @Inject(PersonRecordService) private readonly people: PersonRecordService,
    @InjectPinoLogger(PersonDocumentService.name) private readonly logger: PinoLogger,
  ) {}

  async list(
    actor: CompanyActor,
    personId: string,
    query: ListPersonDocumentsQuery,
  ): Promise<PersonDocumentList> {
    const after =
      query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorShape)[0];
    const rows = await this.database.withScope(companyScope(actor), async (tx) => {
      await this.people.find(tx, personId);
      // The same rule as for one document, asked in the query, so pages hold no gaps.
      const domains = DOCUMENT_DOMAINS.filter((domain) =>
        mayCompany(actor, documentPermission(domain, 'view')),
      );
      return selectDocuments(
        tx,
        eq(personDocuments.personId, personId),
        inArray(documentTypes.domain, domains),
        mayCompany(actor, 'person_document:view_health')
          ? undefined
          : eq(personDocuments.health, false),
        after === undefined ? undefined : gt(personDocuments.id, after),
        query.state === undefined ? undefined : eq(personDocuments.state, query.state),
        query.typeCode === undefined ? undefined : eq(documentTypes.code, query.typeCode),
      )
        .orderBy(asc(personDocuments.id))
        .limit(query.limit + 1);
    });
    const { data, page } = pageOf(rows, query.limit, ({ row }) => [row.id]);
    return { data: data.map(responseOf), page };
  }

  async get(
    actor: CompanyActor,
    personId: string,
    documentId: string,
  ): Promise<PersonDocumentResponse> {
    return responseOf(
      await this.database.withScope(companyScope(actor), (tx) =>
        this.authorise(tx, actor, personId, documentId, 'view'),
      ),
    );
  }

  /** The document, when the company holds it and the caller may do this with it. */
  async authorise(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    action: DocumentAction,
  ): Promise<Found> {
    const [found] = await selectDocuments(
      tx,
      eq(personDocuments.id, documentId),
      eq(personDocuments.personId, personId),
    );
    if (found === undefined) throw notFound();
    assertMayDocument(actor, { domain: found.domain, health: found.row.health }, action);
    return found;
  }

  /** Before a create is run or replayed: the person is held, and the type is one to add. */
  async authoriseCreate(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentTypeId: string,
  ): Promise<void> {
    await this.people.find(tx, personId);
    const [type] = await tx
      .select()
      .from(documentTypes)
      .where(eq(documentTypes.id, documentTypeId));
    if (type === undefined) throw referenceInvalid('documentTypeId');
    if (type.subjectKind !== 'person' || type.expirySource !== 'own') {
      throw typeNotApplicable('This type is not a document of a person.');
    }
    assertMayDocument(actor, type, 'create');
  }

  async createIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    { documentTypeId, submit, ...input }: CreatePersonDocument,
  ): Promise<PersonDocumentResponse> {
    const draft = await this.insert(tx, actor, personId, { documentTypeId }, input);
    return this.submittedIf(tx, actor, draft, submit);
  }

  async renewIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    { submit, ...input }: RenewPersonDocument,
  ): Promise<PersonDocumentResponse> {
    const { row } = await this.authorise(tx, actor, personId, documentId, 'create');
    const source = { documentTypeId: row.documentTypeId, supersedesId: row.id };
    const draft = await this.insert(tx, actor, personId, source, input);
    return this.submittedIf(tx, actor, draft, submit);
  }

  /**
   * A renewal draft for a paper that a PRO case names. The case is the permission (design 6.4), so
   * the caller has checked it; nothing of the document is answered here.
   */
  async draftRenewalIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    source: Pick<DocumentRow, 'id' | 'personId' | 'documentTypeId'>,
    input: Omit<RenewPersonDocument, 'submit'>,
  ): Promise<string> {
    const from = { documentTypeId: source.documentTypeId, supersedesId: source.id };
    return this.insertRow(tx, actor, source.personId, from, input);
  }

  private async submittedIf(
    tx: TenantTransaction,
    actor: CompanyActor,
    draft: PersonDocumentResponse,
    submit: boolean | undefined,
  ): Promise<PersonDocumentResponse> {
    return submit === true
      ? this.submitIn(tx, actor, draft.personId, draft.id, draft.rowVersion)
      : draft;
  }

  async update(
    actor: CompanyActor,
    personId: string,
    documentId: string,
    expected: number,
    { number, ...patch }: PatchPersonDocument,
  ): Promise<PersonDocumentResponse> {
    return answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        await this.lock(tx, actor, personId, documentId, expected);
        const sealed =
          number === undefined ? {} : await this.seal(tx, personId, documentId, number);
        return this.write(
          tx,
          actor,
          personId,
          documentId,
          { ...patch, ...sealed },
          'person_document.changed',
        );
      }),
    );
  }

  async submitIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    expected: number,
  ): Promise<PersonDocumentResponse> {
    const before = await this.lock(tx, actor, personId, documentId, expected);
    if (before.state !== 'draft') throw stateInvalid(undefined);
    const submitted = await this.write(
      tx,
      actor,
      personId,
      documentId,
      { state: 'submitted', submittedBy: actor.userId },
      'person_document.submitted',
    );
    if (submitted.supersedesId !== null) {
      await this.record(tx, actor, 'person_document.superseded', submitted.supersedesId, {
        state: 'superseded',
      });
    }
    return submitted;
  }

  async archiveIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    expected: number,
  ): Promise<PersonDocumentResponse> {
    const before = await this.lock(tx, actor, personId, documentId, expected);
    if (before.state !== 'submitted') throw stateInvalid(undefined);
    return this.write(
      tx,
      actor,
      personId,
      documentId,
      { state: 'archived' },
      'person_document.archived',
    );
  }

  /** Only a draft is removed: what was submitted is evidence, and stays. */
  async remove(
    actor: CompanyActor,
    personId: string,
    documentId: string,
    expected: number,
  ): Promise<{ documentId: string }> {
    return answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        const before = await this.lock(tx, actor, personId, documentId, expected);
        if (before.state !== 'draft') throw stateInvalid(undefined);
        await tx
          .update(personDocuments)
          .set({
            deletedAt: new Date(),
            updatedAt: new Date(),
            updatedBy: actor.userId,
            rowVersion: before.rowVersion + 1,
          })
          .where(eq(personDocuments.id, documentId));
        await this.record(tx, actor, 'person_document.removed', documentId, {
          rowVersion: before.rowVersion + 1,
        });
        return { documentId };
      }),
    );
  }

  private async lock(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    expected: number,
  ): Promise<DocumentRow> {
    await this.authorise(tx, actor, personId, documentId, 'edit');
    await this.assertPersonCurrent(tx, actor, personId);
    const [row] = await tx
      .select()
      .from(personDocuments)
      .where(and(eq(personDocuments.id, documentId), isNull(personDocuments.deletedAt)))
      .for('update');
    if (row === undefined) throw notFound();
    assertRowVersionMatches(expected, row.rowVersion);
    return row;
  }

  /** A document takes a change only while its person's company is current. */
  async assertPersonCurrent(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
  ): Promise<void> {
    const { employerOrgId } = await this.people.find(tx, personId);
    await assertCompanyCurrent(tx, actor, employerOrgId);
  }

  /** The two number columns; `null` clears them. */
  private async seal(
    tx: TenantTransaction,
    personId: string,
    documentId: string,
    number: string | null,
  ) {
    return number === null
      ? { numberEnc: null, numberMask: null }
      : sealDocumentNumber(this.encryption, tx, { personId, documentId, number });
  }

  private async insert(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    source: { readonly documentTypeId: string; readonly supersedesId?: string },
    input: Omit<RenewPersonDocument, 'submit'>,
  ): Promise<PersonDocumentResponse> {
    const id = await this.insertRow(tx, actor, personId, source, input);
    return responseOf(await this.authorise(tx, actor, personId, id, 'view'));
  }

  private async insertRow(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    source: { readonly documentTypeId: string; readonly supersedesId?: string },
    { number, ...fields }: Omit<RenewPersonDocument, 'submit'>,
  ): Promise<string> {
    await this.assertPersonCurrent(tx, actor, personId);
    // The number is sealed to its row, so the id is made first.
    const id = randomUUID();
    const sealed =
      number === undefined || number === null ? {} : await this.seal(tx, personId, id, number);
    await tx.insert(personDocuments).values({
      ...fields,
      ...sealed,
      ...source,
      id,
      tenantId: actor.tenantId,
      ownerOrgId: actor.orgId,
      personId,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    });
    await this.record(tx, actor, 'person_document.created', id, {
      personId,
      documentTypeId: source.documentTypeId,
    });
    return id;
  }

  private async write(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
    values: Partial<typeof personDocuments.$inferInsert>,
    action: string,
  ): Promise<PersonDocumentResponse> {
    const { row } = await this.authorise(tx, actor, personId, documentId, 'view');
    await tx
      .update(personDocuments)
      .set({
        ...values,
        updatedAt: new Date(),
        updatedBy: actor.userId,
        rowVersion: row.rowVersion + 1,
      })
      .where(eq(personDocuments.id, documentId));
    const after = responseOf(await this.authorise(tx, actor, personId, documentId, 'view'));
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
      recordType: 'person_document',
      recordId,
      after,
    });
    this.logger.info({ documentId: recordId, action }, 'Person document written');
  }
}
