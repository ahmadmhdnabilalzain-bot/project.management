import type { CustodyEvent } from '@pm/contracts';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { organisations } from '../../../../platform/database/schema/organisations.js';
import { participants } from '../../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { sampleCustodyEvents } from '../register.schema.js';

export type NewCustodyEvent = Omit<typeof sampleCustodyEvents.$inferInsert, 'seq'>;

export class CustodyRepository {
  /** Oldest first. */
  async log(tx: TenantTransaction, entryId: string): Promise<CustodyEvent[]> {
    const rows = await tx
      .select({
        event: sampleCustodyEvents,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
      })
      .from(sampleCustodyEvents)
      .innerJoin(organisations, eq(organisations.id, sampleCustodyEvents.holderOrgId))
      .where(eq(sampleCustodyEvents.approvedSampleId, entryId))
      .orderBy(asc(sampleCustodyEvents.seq));
    return rows.map(({ event, nameEn, nameAr }) => ({
      id: event.id,
      seq: event.seq,
      eventKind: event.eventKind,
      placeKind: event.placeKind,
      placeText: event.placeText,
      placeLocationNodeId: event.placeLocationNodeId,
      holder: { nameEn, nameAr },
      note: event.note,
      recordedAt: event.createdAt.toISOString(),
    }));
  }

  /** A sample may be kept by any company on the project, the consultant and client included. */
  async isProjectParty(tx: TenantTransaction, projectId: string, orgId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: participants.id })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.organisationId, orgId),
          eq(participants.status, 'active'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.length > 0;
  }

  /** The caller holds the register entry's lock, so the next number is free. */
  async append(tx: TenantTransaction, event: NewCustodyEvent, seq: number): Promise<void> {
    await tx.insert(sampleCustodyEvents).values({ ...event, seq });
  }
}
