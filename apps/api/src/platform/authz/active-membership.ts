import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { memberships } from '../database/schema/memberships.js';
import { organisations } from '../database/schema/organisations.js';
import { users } from '../database/schema/users.js';
import type { RequestPrincipal } from './request-principal.js';

export const ACTIVE_MEMBERSHIP = Symbol('ACTIVE_MEMBERSHIP');

/** Whether the person still belongs, now, to the organisation they act for. */
export interface ActiveMembership {
  isActive(principal: Pick<RequestPrincipal, 'tenantId' | 'userId' | 'orgId'>): Promise<boolean>;
}

/**
 * Read on each request, so a removal takes effect at once. Membership, user and organisation must
 * all be live. A record-only organisation has no logins, so it has no member to ask about.
 */
export class DatabaseActiveMembership implements ActiveMembership {
  constructor(private readonly database: Pick<Database, 'withTenant'>) {}

  async isActive({
    tenantId,
    userId,
    orgId,
  }: Pick<RequestPrincipal, 'tenantId' | 'userId' | 'orgId'>): Promise<boolean> {
    const found = await this.database.withTenant(tenantId, (tx) =>
      tx
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(organisations, eq(organisations.id, memberships.organisationId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.organisationId, orgId),
            eq(memberships.status, 'active'),
            isNull(memberships.deletedAt),
            isNull(users.deletedAt),
            isNull(organisations.deletedAt),
          ),
        )
        .limit(1),
    );
    return found.length > 0;
  }
}
