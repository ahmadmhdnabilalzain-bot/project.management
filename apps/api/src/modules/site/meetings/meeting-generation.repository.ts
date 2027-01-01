import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import {
  meetingSeries,
  participants,
  recordPartyGrant,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** A company that takes part in a project and may write on it. */
export interface Runner {
  readonly projectId: string;
  readonly organisationId: string;
}

export interface SeriesDue {
  readonly id: string;
  /** The person who started it: a generated row names one. */
  readonly createdBy: string;
}

/** What the nightly generation looks up (design 03 section 3.3). */
export class MeetingGenerationRepository {
  /** Every active participation with a login, in a stable order. Read by tenant alone. */
  async runners(tx: TenantTransaction): Promise<readonly Runner[]> {
    return tx
      .selectDistinct({
        projectId: participants.projectId,
        organisationId: participants.organisationId,
      })
      .from(participants)
      .where(
        and(
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      )
      .orderBy(asc(participants.projectId), asc(participants.organisationId));
  }

  /**
   * The recurring series the bound company runs: it holds the originator grant, as after a
   * hand-over too. Inside its `withScope`, so no other series exists here.
   */
  async seriesRunBy(
    tx: TenantTransaction,
    { projectId, organisationId }: Runner,
  ): Promise<readonly SeriesDue[]> {
    return tx
      .select({ id: meetingSeries.id, createdBy: meetingSeries.createdBy })
      .from(meetingSeries)
      .innerJoin(
        recordPartyGrant,
        and(
          eq(recordPartyGrant.recordType, 'meeting_series'),
          eq(recordPartyGrant.recordId, meetingSeries.id),
          eq(recordPartyGrant.orgId, organisationId),
          eq(recordPartyGrant.grantRole, 'originator'),
        ),
      )
      .where(
        and(
          eq(meetingSeries.projectId, projectId),
          eq(meetingSeries.status, 'active'),
          isNotNull(meetingSeries.recurrenceRrule),
        ),
      )
      .orderBy(asc(meetingSeries.id));
  }
}
