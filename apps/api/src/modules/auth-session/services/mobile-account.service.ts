import {
  MAX_SESSION_PROJECTS,
  type MobileInstallation,
  type MobileMe,
  PROBLEM_CODES,
} from '@pm/contracts';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { activeOrganisation } from '../domain/organisation.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import type { ParticipationRepository } from '../repositories/participation.repository.js';
import { NotSignedInError } from './auth-errors.js';
import type { BearerCallers } from './bearer-caller.js';
import { seatedProjects } from './session-project.service.js';
import { readInTenant } from './tenant-read.js';

/** The oldest phone app this code still serves. Raise it when an answer changes incompatibly. */
const MINIMUM_APP_VERSION = '0.1.0';

const noPhones = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'This installation offers no phone app.');

export class MobileAccountService {
  constructor(
    private readonly deps: {
      readonly phones: { readonly bearer: BearerCallers; readonly clientId: string } | null;
      readonly issuer: string;
      readonly identities: Pick<IdentityRepository, 'findUserIdInTenant'>;
      readonly participations: ParticipationRepository;
      readonly database: Database;
    },
  ) {}

  installation(): MobileInstallation {
    const { phones, issuer } = this.deps;
    if (phones === null) throw noPhones();
    return {
      issuer,
      clientId: phones.clientId,
      minimumAppVersion: MINIMUM_APP_VERSION,
    };
  }

  async me(
    headers: Record<string, string | string[] | undefined>,
    requestId: string,
  ): Promise<MobileMe> {
    if (this.deps.phones === null) throw noPhones();
    const record = await this.deps.phones.bearer.resolve(headers, requestId);
    const tenantId = record.activeTenantId;
    if (tenantId === null) throw new NotSignedInError();
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => {
      const userId = await this.deps.identities.findUserIdInTenant(tx, record.identityId);
      if (userId === null) return null;
      const profile = await this.deps.participations.findProfile(tx, userId);
      if (profile === null) return null;
      const organisationId = activeOrganisation(record, profile);
      const seats =
        organisationId === null
          ? []
          : await this.deps.participations.listSeats(tx, userId, organisationId);
      return { userId, profile, organisationId, seats };
    });
    if (found === null) throw new NotSignedInError();
    const { userId, profile, organisationId, seats } = found;
    return {
      userId,
      displayName: profile.displayName,
      locale: profile.locale,
      companies: [...profile.organisations],
      organisationId,
      projects: seatedProjects(tenantId, userId, seats).slice(0, MAX_SESSION_PROJECTS),
    };
  }
}
