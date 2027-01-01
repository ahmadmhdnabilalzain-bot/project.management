import type { SubmittalDateKind } from '@pm/contracts';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import {
  organisations,
  participants,
  projectMembers,
  submittalDateEvents,
  submittalRevisions,
  submittals,
} from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { currentDue } from './current-date.js';

/** The newest revision that was sent: the one whose dates are in force. */
export interface SentRevision {
  readonly id: string;
  readonly tenantId: string;
  readonly projectId: string;
  readonly revisionNo: number;
  readonly state: string;
  readonly ownerOrgId: string;
  readonly reviewFirst: string | null;
  readonly reviewCurrent: string | null;
  readonly resubmissionFirst: string | null;
  readonly resubmissionCurrent: string | null;
  readonly workflowInstanceId: string | null;
  readonly workflowCycle: number | null;
}

export interface DateEvent {
  readonly revisionId: string;
  readonly seq: number;
  readonly kind: SubmittalDateKind;
  readonly dateBefore: string;
  readonly dateAfter: string;
  readonly reason: string | null;
  readonly byOrgId: string;
  readonly organisationName: string;
  readonly at: Date;
}

export type NewDateEvent = Omit<typeof submittalDateEvents.$inferInsert, 'id' | 'at'> & {
  readonly at: Date;
};

const NOT_SENT = ['draft', 'discarded'];
const NAME = 'submittal_revisions';

export class SubmittalDateRepository {
  /** One change of a submittal's dates at a time; also refuses a record the caller cannot see. */
  async lock(tx: TenantTransaction, projectId: string, submittalId: string): Promise<void> {
    await tx
      .select({ id: submittals.id })
      .from(submittals)
      .where(and(eq(submittals.projectId, projectId), eq(submittals.id, submittalId)))
      .for('update');
  }

  async latestSent(tx: TenantTransaction, submittalId: string): Promise<SentRevision | null> {
    const [row] = await tx
      .select({
        id: submittalRevisions.id,
        tenantId: submittalRevisions.tenantId,
        projectId: submittalRevisions.projectId,
        revisionNo: submittalRevisions.revisionNo,
        state: submittalRevisions.state,
        ownerOrgId: submittalRevisions.ownerOrgId,
        reviewFirst: submittalRevisions.reviewDueOn,
        reviewCurrent: sql<string | null>`${currentDue('review', NAME)}::text`,
        resubmissionFirst: submittalRevisions.resubmissionDueOn,
        resubmissionCurrent: sql<string | null>`${currentDue('resubmission', NAME)}::text`,
        workflowInstanceId: submittalRevisions.workflowInstanceId,
        workflowCycle: submittalRevisions.workflowCycle,
      })
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.submittalId, submittalId),
          notInArray(submittalRevisions.state, NOT_SENT),
        ),
      )
      .orderBy(desc(submittalRevisions.revisionNo))
      .limit(1);
    return row ?? null;
  }

  /** Oldest first. Row security gives the rows of the revisions the caller may read. */
  async eventsOf(
    tx: TenantTransaction,
    revisionIds: readonly string[],
  ): Promise<readonly DateEvent[]> {
    if (revisionIds.length === 0) return [];
    const rows = await tx
      .select({
        revisionId: submittalDateEvents.revisionId,
        seq: submittalDateEvents.seq,
        kind: submittalDateEvents.kind,
        dateBefore: submittalDateEvents.dateBefore,
        dateAfter: submittalDateEvents.dateAfter,
        reason: submittalDateEvents.reason,
        byOrgId: submittalDateEvents.byOrgId,
        organisationName: organisations.legalNameEn,
        at: submittalDateEvents.at,
      })
      .from(submittalDateEvents)
      .innerJoin(organisations, eq(organisations.id, submittalDateEvents.byOrgId))
      .where(inArray(submittalDateEvents.revisionId, [...revisionIds]))
      .orderBy(asc(submittalDateEvents.at), asc(submittalDateEvents.seq));
    return rows.map((row) => ({ ...row, kind: row.kind as SubmittalDateKind }));
  }

  /** The people seated on the project for one company. */
  async seatedUsers(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
  ): Promise<readonly string[]> {
    const rows = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(participants, eq(participants.id, projectMembers.participantId))
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          eq(participants.organisationId, organisationId),
          isNull(projectMembers.deletedAt),
        ),
      );
    return rows.map((row) => row.userId);
  }

  async add(tx: TenantTransaction, event: NewDateEvent): Promise<string> {
    const [row] = await tx
      .insert(submittalDateEvents)
      .values(event)
      .returning({ id: submittalDateEvents.id });
    if (row === undefined) throw new Error('A date change was not written.');
    return row.id;
  }
}
