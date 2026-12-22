import { PROBLEM_CODES, type ProjectDetail, type SessionProject } from '@pm/contracts';
import { heldPermissions } from '@pm/policy';
import { z } from 'zod';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { activeOrganisation } from '../domain/organisation.js';
import { principalFor } from '../domain/participation.js';
import type { ParticipationRepository } from '../repositories/participation.repository.js';
import type { CallerContext } from './auth-flow.service.js';
import type {
  ActiveSession,
  ProfileReader,
  SessionAccessService,
} from './session-access.service.js';
import type { SessionService } from './session.service.js';
import { readInTenant } from './tenant-read.js';

const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

/**
 * What a signed-in person can open (design `auth-session-slice-2.md`, slice 2b). A seat appears
 * only if `principalFor` accepts it, so the screens never offer what a route would refuse.
 */
export class SessionProjectService implements ProfileReader {
  constructor(
    private readonly deps: {
      readonly participations: ParticipationRepository;
      readonly database: Database;
    },
  ) {}

  find(tenantId: string, userId: string) {
    return readInTenant(this.deps.database, tenantId, (tx) =>
      this.deps.participations.findProfile(tx, userId),
    );
  }

  /** The projects of the chosen company; none while a person of several has not chosen. */
  async list(
    session: ActiveSession,
    access: SessionAccessService,
    caller: CallerContext,
  ): Promise<SessionProject[]> {
    const { tenantId, userId } = seatedUser(session);
    if (tenantId === null || userId === null) return [];
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => ({
      profile: await this.deps.participations.findProfile(tx, userId),
      seats: await this.deps.participations.listSeats(tx, userId),
    }));
    if (found.profile === null) {
      return access.endForRemovedUser(session, tenantId, caller);
    }
    const organisationId = activeOrganisation(session.record, found.profile);
    return found.seats
      .filter((seat) => seat.organisationId === organisationId)
      .filter(
        (seat) =>
          principalFor({ tenantId, userId, ...seat, roles: [], locationPaths: new Map() }) !== null,
      )
      .map((seat) => ({
        projectId: seat.projectId,
        name: seat.projectName,
        partyType: seat.partyType,
        suspended: seat.participantStatus === 'suspended',
      }));
  }

  /** One seat with what it permits. Any reason it is not the caller's answers the same 404. */
  async describe(session: ActiveSession, projectId: unknown): Promise<ProjectDetail> {
    const { tenantId, userId } = seatedUser(session);
    const id = z.uuid().safeParse(projectId);
    if (tenantId === null || userId === null || !id.success) throw notFound();
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => ({
      seat: await this.deps.participations.loadParticipation(tx, tenantId, userId, id.data),
      name: await this.deps.participations.findProjectName(tx, id.data),
    }));
    const principal = found.seat === null ? null : principalFor(found.seat)?.principal;
    if (found.seat === null || principal == null || found.name === null) throw notFound();
    return {
      projectId: id.data,
      name: found.name,
      partyType: found.seat.partyType,
      suspended: principal.suspended === true,
      permissions: heldPermissions(principal, id.data),
    };
  }

  /** Accepts only a company the person is an active member of. */
  async chooseOrganisation(
    session: ActiveSession,
    sessions: SessionService,
    organisationId: string,
  ): Promise<void> {
    const { tenantId, userId } = seatedUser(session);
    const profile = tenantId === null || userId === null ? null : await this.find(tenantId, userId);
    if (!profile?.organisations.some((own) => own.organisationId === organisationId)) {
      throw notFound();
    }
    await sessions.chooseOrganisation(session.hash, session.record, organisationId);
  }
}

function seatedUser(session: ActiveSession) {
  return { tenantId: session.record.activeTenantId, userId: session.record.userId };
}
