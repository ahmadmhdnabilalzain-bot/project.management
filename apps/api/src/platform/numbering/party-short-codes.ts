import { and, eq, isNull, sql } from 'drizzle-orm';
import { participants } from '../database/schema/index.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/**
 * The code a company is known by on a project, for the `{ORG}` part of a document number.
 * Every number that prints a company takes it from here, so the code freezes with its first use.
 */
export class PartyShortCodes {
  async issue(
    tx: TenantTransaction,
    { projectId, organisationId }: { readonly projectId: string; readonly organisationId: string },
  ): Promise<string> {
    const theirs = and(
      eq(participants.projectId, projectId),
      eq(participants.organisationId, organisationId),
    );
    // Only the first number writes, so later ones do not queue on the company's row.
    await tx
      .update(participants)
      .set({ shortCodeUsedAt: sql`now()` })
      .where(and(theirs, isNull(participants.shortCodeUsedAt)));
    const [row] = await tx
      .select({ shortCode: participants.shortCode })
      .from(participants)
      .where(theirs)
      .limit(1);
    if (row === undefined) {
      throw new Error('A number names a company that does not take part in the project.');
    }
    return row.shortCode;
  }
}
