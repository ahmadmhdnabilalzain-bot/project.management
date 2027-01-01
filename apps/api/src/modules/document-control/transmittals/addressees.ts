/** Whom a company may address: another company of the project, present and able to sign in. */
import { PROBLEM_CODES, type TransmittalAddressee } from '@pm/contracts';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { participants } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';

export interface Addressee extends TransmittalAddressee {
  readonly orgId: string;
}

/** The addressees with their companies; refused as a whole if one may not be addressed. */
export async function assertAddressable(
  tx: TenantTransaction,
  { projectId, orgId }: { readonly projectId: string; readonly orgId: string },
  wanted: readonly TransmittalAddressee[],
): Promise<Addressee[]> {
  const found = await tx
    .select({ id: participants.id, orgId: participants.organisationId })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(
          participants.id,
          wanted.map(({ participantId }) => participantId),
        ),
        ne(participants.organisationId, orgId),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        isNull(participants.deletedAt),
      ),
    );
  const orgOf = new Map(found.map((row) => [row.id, row.orgId]));
  return wanted.map((addressee) => {
    const company = orgOf.get(addressee.participantId);
    if (company === undefined) {
      throw new DomainError(
        PROBLEM_CODES.referenceInvalid,
        422,
        'Only another company of the project that signs in can be addressed.',
      );
    }
    return { ...addressee, orgId: company };
  });
}
