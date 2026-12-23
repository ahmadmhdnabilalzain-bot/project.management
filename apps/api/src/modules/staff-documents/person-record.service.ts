import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { users } from '../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { createWorker, workerNames } from '../roster/index.js';
import { type CompanyActor, companyScope, mayCompany } from './company-actor.js';
import { decodeCursor, pageOf } from './cursor.js';
import { answeringRefusals } from './document-refusals.js';
import {
  type CreatePersonRecord,
  type ListPersonRecordsQuery,
  type PatchPersonRecord,
  type PersonRecordList,
  type PersonRecordResponse,
  recordParamSchema,
} from './documents.contract.js';
import { personRecords } from './person.schema.js';
import { notFound } from './staff-documents.errors.js';

export type PersonRow = typeof personRecords.$inferSelect;

const cursorShape = recordParamSchema.array().length(1);

/**
 * The people whose records a company holds. Every statement runs in the company's scope. Names and
 * the residency regime appear in no log line and no audit event.
 */
@Injectable()
export class PersonRecordService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @InjectPinoLogger(PersonRecordService.name) private readonly logger: PinoLogger,
  ) {}

  async list(actor: CompanyActor, query: ListPersonRecordsQuery): Promise<PersonRecordList> {
    const after =
      query.cursor === undefined ? undefined : decodeCursor(query.cursor, cursorShape)[0];
    return this.database.withScope(companyScope(actor), async (tx) => {
      const rows = await tx
        .select()
        .from(personRecords)
        .where(
          and(
            after === undefined ? undefined : gt(personRecords.id, after),
            query.staffRoleId === undefined
              ? undefined
              : eq(personRecords.staffRoleId, query.staffRoleId),
            query.status === undefined ? undefined : eq(personRecords.status, query.status),
          ),
        )
        .orderBy(asc(personRecords.id))
        .limit(query.limit + 1);
      const { data, page } = pageOf(rows, query.limit, (row) => [row.id]);
      return { data: await this.responses(tx, actor, data), page };
    });
  }

  async get(actor: CompanyActor, personId: string): Promise<PersonRecordResponse> {
    return this.database.withScope(companyScope(actor), async (tx) =>
      this.response(tx, actor, await this.find(tx, personId)),
    );
  }

  /** A new worker and their record, both held by the caller's company. */
  async createIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    { fullName, employerOrganisationId, ...fields }: CreatePersonRecord,
  ): Promise<PersonRecordResponse> {
    const holding = {
      tenantId: actor.tenantId,
      ownerOrgId: actor.orgId,
      employerOrgId: employerOrganisationId ?? actor.orgId,
    };
    const workerId = await createWorker(tx, { ...holding, fullName, createdBy: actor.userId });
    const [row] = await tx
      .insert(personRecords)
      .values({
        ...holding,
        ...fields,
        subjectKind: 'worker',
        workerId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    if (row === undefined) throw new Error('An insert returned no person record row.');
    await this.record(tx, actor, 'person_record.created', row);
    // The stored answer of the key holds it, so the S3 regime stays out: a read returns it.
    const { residencyRegime: _regime, ...created } = await this.response(tx, actor, row);
    return created;
  }

  async update(
    actor: CompanyActor,
    personId: string,
    expected: number,
    patch: PatchPersonRecord,
  ): Promise<PersonRecordResponse> {
    return answeringRefusals(() =>
      this.database.withScope(companyScope(actor), async (tx) => {
        const [before] = await tx
          .select()
          .from(personRecords)
          .where(eq(personRecords.id, personId))
          .for('update');
        if (before === undefined) throw notFound();
        assertRowVersionMatches(expected, before.rowVersion);
        const [after] = await tx
          .update(personRecords)
          .set({
            ...patch,
            updatedAt: new Date(),
            updatedBy: actor.userId,
            rowVersion: before.rowVersion + 1,
          })
          .where(eq(personRecords.id, personId))
          .returning();
        if (after === undefined) throw notFound();
        await this.record(tx, actor, 'person_record.changed', after);
        return this.response(tx, actor, after);
      }),
    );
  }

  /** Throws 404 unless the company holds the person's record. */
  async find(tx: TenantTransaction, personId: string): Promise<PersonRow> {
    const [row] = await tx.select().from(personRecords).where(eq(personRecords.id, personId));
    if (row === undefined) throw notFound();
    return row;
  }

  private async response(
    tx: TenantTransaction,
    actor: CompanyActor,
    row: PersonRow,
  ): Promise<PersonRecordResponse> {
    const [response] = await this.responses(tx, actor, [row]);
    if (response === undefined) throw notFound();
    return response;
  }

  private async responses(
    tx: TenantTransaction,
    actor: CompanyActor,
    rows: readonly PersonRow[],
  ): Promise<PersonRecordResponse[]> {
    const workers = await workerNames(
      tx,
      rows.flatMap((row) => (row.workerId === null ? [] : [row.workerId])),
    );
    const userIds = rows.flatMap((row) => (row.userId === null ? [] : [row.userId]));
    const signedIn =
      userIds.length === 0
        ? []
        : await tx
            .select({ id: users.id, name: users.displayName })
            .from(users)
            .where(inArray(users.id, userIds));
    const userNames = new Map(signedIn.map((user) => [user.id, user.name]));
    const showRegime = mayCompany(actor, 'worker:view_identity');
    return rows.map((row) => ({
      id: row.id,
      fullName: workers.get(row.workerId ?? '') ?? userNames.get(row.userId ?? '') ?? '',
      subjectKind: row.subjectKind as PersonRecordResponse['subjectKind'],
      employerOrganisationId: row.employerOrgId,
      staffRoleId: row.staffRoleId,
      emirateProfile: row.emirateProfile as PersonRecordResponse['emirateProfile'],
      ...(showRegime
        ? { residencyRegime: row.residencyRegime as PersonRecordResponse['residencyRegime'] }
        : {}),
      status: row.status as PersonRecordResponse['status'],
      rowVersion: row.rowVersion,
    }));
  }

  private async record(
    tx: TenantTransaction,
    actor: CompanyActor,
    action: string,
    row: PersonRow,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: 'person_record',
      recordId: row.id,
      after: { rowVersion: row.rowVersion, staffRoleId: row.staffRoleId },
    });
    this.logger.info({ personId: row.id, action }, 'Person record written');
  }
}
