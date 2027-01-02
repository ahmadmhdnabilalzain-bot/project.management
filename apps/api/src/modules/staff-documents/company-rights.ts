import { decideCompany, type Permission } from '@pm/policy';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { companySeatFor, ParticipationRepository } from '../auth-session/index.js';
import type { NotificationViewer } from '../platform/notifications/ports.js';

/** What the person may do with the papers of the company they are told as, or `undefined`. */
export async function companyRights(
  database: ScopedDatabase,
  { tenantId, userId, organisationId }: Omit<NotificationViewer, 'locale'>,
): Promise<((permission: Permission) => boolean) | undefined> {
  const grant = await database.withTenant(tenantId, (tx) =>
    new ParticipationRepository().findCompanyGrant(tx, userId, organisationId),
  );
  if (grant === null || grant.awaitingAppointment === true) return undefined;
  const seat = companySeatFor({ tenantId, userId, organisationId }, grant);
  return (permission) =>
    decideCompany(seat, permission, { tenantId, ownerOrgId: organisationId }).effect === 'allow';
}
