import { and, asc, eq, isNull } from 'drizzle-orm';
import { organisations, participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

/** Every appointment of the project, the removed ones too, with its company's names. */
export function projectAppointments(tx: TenantTransaction, projectId: string) {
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
    .where(and(eq(participants.projectId, projectId), isNull(participants.deletedAt)))
    .orderBy(asc(organisations.legalNameEn), asc(participants.id));
}

export type Appointment = Awaited<ReturnType<typeof projectAppointments>>[number];
