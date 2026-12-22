import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { memberships } from '../database/schema/memberships.js';
import { organisations } from '../database/schema/organisations.js';
import { participants } from '../database/schema/participants.js';
import { users } from '../database/schema/users.js';
import type { RequestPrincipal } from './request-principal.js';

export const ACTIVE_MEMBERSHIP = Symbol('ACTIVE_MEMBERSHIP');

/** Whether the person still belongs, now, to the organisation they act for. */
export interface ActiveMembership {
  isActive(principal: Pick<RequestPrincipal, 'tenantId' | 'userId' | 'orgId'>): Promise<boolean>;
}

/**
 * True unless every live appointment of the organisation is record-only (L-061). One that is not
 * appointed to any project, such as a new host organisation, is not on record.
 */
export const notOnlyOnRecord = sql`(
  select coalesce(bool_or(${participants.accessMode} <> 'record_only'), true)
  from ${participants}
  where ${participants.organisationId} = ${memberships.organisationId}
    and ${participants.status} <> 'removed' and ${participants.deletedAt} is null
)`;

/**
 * Read on each request, so a removal takes effect at once. Membership, user and organisation must
 * all be live. A record-only organisation has no logins: a membership it should not have opens
 * nothing.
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
            notOnlyOnRecord,
          ),
        )
        .limit(1),
    );
    return found.length > 0;
  }
}
