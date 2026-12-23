import { and, asc, eq, isNull, sql } from 'drizzle-orm';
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

/**
 * Approval steps the company has open work on, and records whose approval names it for a later
 * step. Counts only; the database answers the host only.
 */
export async function workflowStandingOf(
  tx: TenantTransaction,
  organisationId: string,
): Promise<{ readonly openSteps: number; readonly namedLater: number }> {
  const found = await tx.execute<{ open_steps: number; named_later: number }>(
    sql`select open_steps, named_later from workflow_standing_of(${organisationId}::uuid)`,
  );
  const [row] = found.rows;
  if (row === undefined) throw new Error('The standing of the company was not answered.');
  return { openSteps: row.open_steps, namedLater: row.named_later };
}
