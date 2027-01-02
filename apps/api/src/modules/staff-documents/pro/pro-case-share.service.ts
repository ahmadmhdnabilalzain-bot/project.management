import type { ShareWithPro } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { memberships, organisationMemberRoles } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { CompanyActor } from '../company-actor.js';
import { assertCompanyCurrent } from '../company-currency.js';
import { CompanyDocumentService } from '../company-document.service.js';
import { stateInvalid } from '../document-refusals.js';
import { PersonDocumentService } from '../person-document.service.js';
import { PersonRecordService } from '../person-record.service.js';
import { documentTypes } from '../staff-documents.schema.js';
import { proRoleRequired, typeNotApplicable } from '../staff-documents.errors.js';
import { defaultAction, defaultTargetDate, LIVE_STATUSES } from './pro-case-rules.js';
import { ProCaseLog } from './pro-case-log.js';
import type { ProCaseRow } from './pro-case.reads.js';
import { proCaseItems, proCases } from './pro-case.schema.js';

interface Subject {
  readonly personId: string | null;
  readonly companyOrgId: string;
  readonly documentTypeId: string;
  readonly expiryDate: string | null;
  readonly paper: { personDocumentId: string } | { companyDocumentId: string };
}

export interface Shared {
  readonly row: ProCaseRow;
  /** False when the paper joined a live case. */
  readonly created: boolean;
}

/**
 * "Share with PRO" (design 6.2): a current paper joins the live case of its subject and action, or
 * opens one. Only whoever may read the paper can name it.
 */
@Injectable()
export class ProCaseShareService {
  constructor(
    @Inject(PersonDocumentService) private readonly personDocuments: PersonDocumentService,
    @Inject(PersonRecordService) private readonly people: PersonRecordService,
    @Inject(CompanyDocumentService) private readonly companyDocuments: CompanyDocumentService,
    @Inject(ProCaseLog) private readonly log: ProCaseLog,
  ) {}

  /** The paper of a person the caller may read; for the routes' own check too. */
  async ofPerson(
    tx: TenantTransaction,
    actor: CompanyActor,
    personId: string,
    documentId: string,
  ): Promise<Subject> {
    const { row } = await this.personDocuments.authorise(tx, actor, personId, documentId, 'view');
    // The PRO holds no health permission, so HR renews health papers itself (design 6.4).
    if (row.health)
      throw typeNotApplicable('Health papers are renewed by HR, not through the PRO.');
    if (row.state !== 'submitted') throw stateInvalid(undefined);
    const person = await this.people.find(tx, personId);
    return {
      personId,
      companyOrgId: person.employerOrgId,
      documentTypeId: row.documentTypeId,
      expiryDate: row.expiryDate,
      paper: { personDocumentId: documentId },
    };
  }

  async ofCompany(tx: TenantTransaction, documentId: string): Promise<Subject> {
    const { row } = await this.companyDocuments.find(tx, documentId);
    if (row.state !== 'submitted') throw stateInvalid(undefined);
    return {
      personId: null,
      companyOrgId: row.companyOrgId,
      documentTypeId: row.documentTypeId,
      expiryDate: row.expiryDate,
      paper: { companyDocumentId: documentId },
    };
  }

  async shareIn(
    tx: TenantTransaction,
    actor: CompanyActor,
    subject: Subject,
    input: ShareWithPro,
  ): Promise<Shared> {
    await assertCompanyCurrent(tx, actor, subject.companyOrgId);
    await this.requireSomePro(tx, actor);
    const [type] = await tx
      .select()
      .from(documentTypes)
      .where(eq(documentTypes.id, subject.documentTypeId));
    if (type === undefined) throw new Error('A document has no type.');
    const action = input.requestedAction ?? defaultAction(type);
    // A share made at the same moment waits on the unique index, and then joins that case.
    const [made] = await tx
      .insert(proCases)
      .values({
        tenantId: actor.tenantId,
        ownerOrgId: actor.orgId,
        subjectKind: subject.personId === null ? 'company' : 'person',
        personId: subject.personId,
        companyOrgId: subject.companyOrgId,
        requestedAction: action,
        targetDate: input.targetDate ?? defaultTargetDate(subject.expiryDate),
        initiatedBy: actor.userId,
        updatedBy: actor.userId,
      })
      .onConflictDoNothing()
      .returning();
    const row = made ?? (await this.liveCase(tx, subject, action));
    const added = await tx
      .insert(proCaseItems)
      .values({
        tenantId: actor.tenantId,
        ownerOrgId: actor.orgId,
        caseId: row.id,
        itemRole: 'subject',
        addedBy: actor.userId,
        ...subject.paper,
      })
      .onConflictDoNothing()
      .returning({ id: proCaseItems.id });
    if (made !== undefined) await this.log.changed(tx, actor, row, 'created', input.note);
    else if (added.length > 0) await this.log.changed(tx, actor, row, 'item_added', input.note);
    return { row, created: made !== undefined };
  }

  private async liveCase(
    tx: TenantTransaction,
    subject: Subject,
    action: string,
  ): Promise<ProCaseRow> {
    const [row] = await tx
      .select()
      .from(proCases)
      .where(
        and(
          subject.personId === null
            ? and(isNull(proCases.personId), eq(proCases.companyOrgId, subject.companyOrgId))
            : eq(proCases.personId, subject.personId),
          eq(proCases.requestedAction, action),
          inArray(proCases.status, [...LIVE_STATUSES]),
        ),
      )
      .for('update');
    if (row === undefined) throw new Error('A case in the way of a new one is not there.');
    return row;
  }

  /** A case nobody could work is not opened. */
  private async requireSomePro(tx: TenantTransaction, actor: CompanyActor): Promise<void> {
    const [pro] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.organisationId, actor.orgId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          eq(organisationMemberRoles.roleKey, 'pro'),
        ),
      )
      .limit(1);
    if (pro === undefined) throw proRoleRequired();
  }
}
