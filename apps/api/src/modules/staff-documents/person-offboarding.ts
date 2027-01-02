import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { PersonRecordResponse } from '@pm/contracts';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { assertRowVersionMatches } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { CompanyActor } from './company-actor.js';
import { assertCompanyCurrent } from './company-currency.js';
import { answeringRefusals, lastDayNotAllowed } from './document-refusals.js';
import { PersonRecordService, type PersonRow } from './person-record.service.js';
import { personDocuments, personRecords } from './person.schema.js';
import { ProCaseLog } from './pro/pro-case-log.js';
import { proCases } from './pro/pro-case.schema.js';
import { notFound } from './staff-documents.errors.js';

/**
 * Closes the record of a person who left the employer, in the transaction of the command. Their
 * current documents are archived, so nothing warns about them again, and their drafts are removed.
 */
@Injectable()
export class PersonOffboardingService {
  constructor(
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PersonRecordService) private readonly people: PersonRecordService,
    @Inject(ProCaseLog) private readonly cases: ProCaseLog,
    @InjectPinoLogger(PersonOffboardingService.name) private readonly logger: PinoLogger,
  ) {}

  async offboardIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    expected: number,
    endOfServiceAt: string,
  ): Promise<PersonRecordResponse> {
    return answeringRefusals(async () => {
      const ofPerson = and(
        eq(personDocuments.personId, personId),
        isNull(personDocuments.deletedAt),
      );
      // Documents before the person, the order a submission takes them in, so neither waits on
      // the other for ever.
      await tx
        .select({ id: personDocuments.id })
        .from(personDocuments)
        .where(ofPerson)
        .for('update');
      const [before] = await tx
        .select()
        .from(personRecords)
        .where(eq(personRecords.id, personId))
        .for('update');
      if (before === undefined) throw notFound();
      await assertCompanyCurrent(tx, actor, before.employerOrgId);
      assertRowVersionMatches(expected, before.rowVersion);
      this.requireLastDay(before, endOfServiceAt);

      const changed = {
        updatedAt: this.audit.now(),
        updatedBy: actor.userId,
        rowVersion: sql`${personDocuments.rowVersion} + 1`,
      };
      const removed = await tx
        .update(personDocuments)
        .set({ ...changed, deletedAt: this.audit.now() })
        .where(and(ofPerson, eq(personDocuments.state, 'draft')))
        .returning({ id: personDocuments.id });
      const archived = await tx
        .update(personDocuments)
        .set({ ...changed, state: 'archived' })
        .where(and(ofPerson, eq(personDocuments.state, 'submitted')))
        .returning({ id: personDocuments.id });
      const [after] = await tx
        .update(personRecords)
        .set({
          status: 'offboarded',
          offboardedAt: this.audit.now(),
          endOfServiceAt,
          updatedAt: this.audit.now(),
          updatedBy: actor.userId,
          rowVersion: before.rowVersion + 1,
        })
        .where(eq(personRecords.id, personId))
        .returning();
      if (after === undefined) throw notFound();

      await this.cancelCases(tx, actor, personId);
      for (const { id } of removed) await this.record(tx, actor, 'person_document.removed', id);
      for (const { id } of archived) await this.record(tx, actor, 'person_document.archived', id);
      await this.record(tx, actor, 'person_record.offboarded', personId);
      this.logger.info(
        { personId, archived: archived.length, removed: removed.length },
        'Person offboarded',
      );
      return this.people.answerOf(tx, actor, after);
    });
  }

  /** Nothing is renewed for somebody who left: their live PRO cases close. */
  private async cancelCases(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
  ): Promise<void> {
    const cancelled = await tx
      .update(proCases)
      .set({
        status: 'cancelled',
        closedAt: this.audit.now(),
        updatedAt: this.audit.now(),
        updatedBy: actor.userId,
        rowVersion: sql`${proCases.rowVersion} + 1`,
      })
      .where(and(eq(proCases.personId, personId), isNull(proCases.closedAt)))
      .returning();
    for (const row of cancelled) await this.cases.changed(tx, actor, row, 'status_changed');
  }

  /**
   * Not in the future, not before the record was made, and at most a year back. A project roster
   * is read only inside its project, so an earlier day on one is not counted here.
   */
  private requireLastDay(person: PersonRow, lastDay: string): void {
    const today = dubaiDateOf(this.audit.now());
    const aYearBack = addDays(today, -365);
    if (lastDay > today || lastDay < dubaiDateOf(person.createdAt) || lastDay < aYearBack) {
      throw lastDayNotAllowed(undefined);
    }
  }

  private async record(
    tx: TenantTransaction,
    actor: CompanyActor,
    action: string,
    recordId: string,
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action,
      recordType: action.slice(0, action.indexOf('.')),
      recordId,
    });
  }
}
