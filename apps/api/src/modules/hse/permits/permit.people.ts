/** The people of one company who have a login on the project, by name. */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { participants, projectMembers, users } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export const companyPeople = (tx: TenantTransaction, projectId: string, organisationId: string) =>
  tx
    .selectDistinct({ userId: users.id, name: users.displayName })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(participants.organisationId, organisationId),
        isNull(projectMembers.deletedAt),
      ),
    )
    .orderBy(asc(users.displayName));
