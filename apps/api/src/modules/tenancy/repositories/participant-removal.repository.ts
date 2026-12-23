import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** One appointment of the project that has not ended, with its company's names. */
export function liveAppointments(tx: TenantTransaction, projectId: string) {
  return tx
    .select({
      id: participants.id,
      organisationId: participants.organisationId,
      partyType: participants.partyType,
      partyClass: participants.partyClass,
      status: participants.status,
      accessMode: participants.accessMode,
      isHost: participants.isHost,
      nameEn: organisations.legalNameEn,
      nameAr: organisations.legalNameAr,
    })
    .from(participants)
    .innerJoin(
      organisations,
      and(
        eq(organisations.tenantId, participants.tenantId),
        eq(organisations.id, participants.organisationId),
      ),
    )
    .where(
      and(
        eq(participants.projectId, projectId),
        ne(participants.status, 'removed'),
        isNull(participants.deletedAt),
      ),
    )
    .orderBy(asc(organisations.legalNameEn), asc(participants.id));
}

export type Appointment = Awaited<ReturnType<typeof liveAppointments>>[number];
