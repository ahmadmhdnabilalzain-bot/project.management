/**
 * Which of the people who asked for a revocation still count. A request is half of a two-person
 * decision, so its author must be allowed when the second person confirms, not only when they asked:
 * an account that was compromised or closed meanwhile must not revoke anything.
 */
import { decide, type ResourceContext } from '@pm/policy';
import { and, inArray, isNull } from 'drizzle-orm';
import { users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type ParticipationRepository, principalFor } from '../../auth-session/index.js';

export interface RequesterCheck {
  readonly tenantId: string;
  readonly projectId: string;
  /** The signer's company: a requester counts only in its name. */
  readonly organisationId: string;
  readonly resource: ResourceContext;
}

export async function stillAllowed(
  tx: TenantTransaction,
  participations: Pick<ParticipationRepository, 'loadParticipation'>,
  { tenantId, projectId, organisationId, resource }: RequesterCheck,
  userIds: readonly string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const live = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, [...userIds]), isNull(users.deletedAt)));
  const allowed: string[] = [];
  // In the order they asked, one at a time on the transaction's connection.
  for (const userId of userIds.filter((id) => live.some((user) => user.id === id))) {
    const held = await participations.loadParticipation(tx, tenantId, userId, projectId);
    const principal = held === null ? undefined : principalFor(held)?.principal;
    if (principal?.orgId !== organisationId) continue;
    if (decide({ principal, permission: 'signature:revoke', resource }).effect === 'allow') {
      allowed.push(userId);
    }
  }
  return allowed;
}
