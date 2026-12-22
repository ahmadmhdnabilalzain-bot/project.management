import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { participants, responsibilityRows } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DEMO_RESPONSIBILITIES } from './demo-responsibilities.js';

export interface DemoResponsibilityContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** Keeps the matrix, and so owns the rows. */
  readonly mainContractorOrgId: string;
  /** Demo company reference (`gc-ironbark`) to organisation id. */
  readonly organisationIds: ReadonlyMap<string, string>;
  /** Demo work package reference (`wp-ceilings`) to its work breakdown node. */
  readonly packageIds: ReadonlyMap<string, string>;
}

/**
 * Puts the demo matrix on the demo project, as the application role in the main contractor's
 * scope. A project that already has rows is left alone, so running it again adds nothing.
 */
export async function seedDemoResponsibility(
  database: Pick<Database, 'withScope'>,
  context: DemoResponsibilityContext,
): Promise<void> {
  const { tenantId, projectId, mainContractorOrgId: partyOrgId } = context;
  await database.withScope({ tenantId, projectId, partyOrgId }, async (transaction) => {
    const existing = await transaction
      .select({ id: responsibilityRows.id })
      .from(responsibilityRows)
      .where(eq(responsibilityRows.projectId, projectId))
      .limit(1);
    if (existing.length > 0) return;
    for (const [kind, workPackage, company, status] of DEMO_RESPONSIBILITIES) {
      await transaction.insert(responsibilityRows).values({
        tenantId,
        projectId,
        ownerOrgId: partyOrgId,
        kind,
        wbsNodeId: required(context.packageIds, workPackage, 'work package'),
        responsibleParticipantId: await participantOf(transaction, context, company),
        status,
      });
    }
  });
}

async function participantOf(
  transaction: TenantTransaction,
  { projectId, organisationIds }: DemoResponsibilityContext,
  company: string,
): Promise<string> {
  const rows = await transaction
    .select({ id: participants.id })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, required(organisationIds, company, 'organisation')),
        isNull(participants.deletedAt),
      ),
    )
    .limit(1);
  const found = rows[0];
  if (found === undefined) {
    throw new Error(`Demo responsibility: "${company}" is not on the project`);
  }
  return found.id;
}

function required(ids: ReadonlyMap<string, string>, key: string, kind: string): string {
  const id = ids.get(key);
  if (id === undefined) throw new Error(`Demo responsibility: unknown ${kind} "${key}"`);
  return id;
}
