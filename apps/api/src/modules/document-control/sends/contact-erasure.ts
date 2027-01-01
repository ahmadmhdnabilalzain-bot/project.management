/**
 * Thirty days after a contact is retired, its name and the hash of its address go too; the
 * address went at once. What was sent keeps the company, the files and the time.
 */
import { asc, sql } from 'drizzle-orm';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import { participants, projects } from '../../../platform/database/schema/index.js';
import { SendRepository } from './send.repository.js';

export const ERASE_AFTER_MS = 30 * 24 * 3_600_000;

/** One project at a time and one company at a time, so row security binds every change. */
export async function eraseRetiredContacts(
  database: Pick<Database, 'withTenant' | 'withScope'>,
  tenantId: string,
  now: Date,
  signal: AbortSignal,
): Promise<number> {
  const repository = new SendRepository();
  const audit = new AuditWriter();
  const before = new Date(now.getTime() - ERASE_AFTER_MS);
  const found = await database.withTenant(tenantId, (tx) =>
    tx.select({ id: projects.id }).from(projects).orderBy(asc(projects.id)),
  );
  let erased = 0;
  for (const { id: projectId } of found) {
    const companies = await database.withScope({ tenantId, projectId }, (tx) =>
      tx.selectDistinct({ id: participants.organisationId }).from(participants),
    );
    for (const { id: partyOrgId } of companies) {
      if (signal.aborted) return erased;
      erased += await database.withScope({ tenantId, projectId, partyOrgId }, async (tx) => {
        const ids = await repository.eraseRetired(tx, before);
        for (const id of ids) {
          await audit.record(tx, {
            actorType: 'system',
            actorId: null,
            action: 'subcontractor_contact.erased',
            recordType: 'subcontractor_contact',
            recordId: id,
            after: {},
          });
        }
        return ids.length;
      });
    }
  }
  return erased;
}

export async function installationTenant(
  database: Pick<Database, 'client'>,
): Promise<string | null> {
  const { rows } = await database.client.execute<{ id: string | null }>(
    sql`select public.installation_tenant_id() as id`,
  );
  return rows[0]?.id ?? null;
}
