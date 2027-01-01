/**
 * The private record of an injured person. Reads run under row security, so a caller without an
 * access row reads nothing; the only write is the database function, which decides the holder.
 */
import { and, eq, sql } from 'drizzle-orm';
import {
  incidentCases,
  incidentMedical,
  incidentPersons,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export class IncidentPrivateRepository {
  /** Whether the case is one of this incident's. */
  async hasCase(tx: TenantTransaction, incidentId: string, caseId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: incidentCases.id })
      .from(incidentCases)
      .where(and(eq(incidentCases.incidentId, incidentId), eq(incidentCases.id, caseId)));
    return rows.length > 0;
  }

  async record(
    tx: TenantTransaction,
    caseId: string,
    mode: 'person' | 'medical',
    sealed: Readonly<Record<string, string | null>>,
  ): Promise<void> {
    await tx.execute(
      sql`select public.hse_record_incident_person(${caseId}::uuid, ${mode}, ${JSON.stringify(sealed)}::jsonb)`,
    );
  }

  async person(tx: TenantTransaction, caseId: string) {
    const [row] = await tx.select().from(incidentPersons).where(eq(incidentPersons.caseId, caseId));
    return row ?? null;
  }

  async medical(tx: TenantTransaction, caseId: string) {
    const [row] = await tx.select().from(incidentMedical).where(eq(incidentMedical.caseId, caseId));
    return row ?? null;
  }
}
