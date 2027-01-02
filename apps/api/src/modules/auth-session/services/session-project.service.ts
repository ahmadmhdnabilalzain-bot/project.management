import { NotSignedInError, SessionRevokedError } from './auth-errors.js';
import {
  PROBLEM_CODES,
  type ProjectDetail,
  type SessionProject,
  MAX_SESSION_PROJECTS,
} from '@pm/contracts';
import { heldCompanyPermissions, heldPermissions } from '@pm/policy';
import { z } from 'zod';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { companySeatFor } from '../domain/company.js';
import { activeOrganisation } from '../domain/organisation.js';
import { principalFor } from '../domain/participation.js';
import type {
  ParticipationRepository,
  StoredProfile,
} from '../repositories/participation.repository.js';
import type { CallerContext } from './auth-flow.service.js';
import type { RemovedUserSessions } from './removed-user-sessions.js';
import type { ActiveSession, ProfileReader } from './session-access.service.js';
import type { SessionService } from './session.service.js';
import { readInTenant } from './tenant-read.js';

const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

/** The projects of these seats that give access, as the screens list them. */
export function seatedProjects(
  tenantId: string,
  userId: string,
  seats: Awaited<ReturnType<ParticipationRepository['listSeats']>>,
): SessionProject[] {
  if (seats.length > MAX_SESSION_PROJECTS) {
    throw new TooManySeatsError();
  }
  return seats
    .filter(
      (seat) =>
        principalFor({ tenantId, userId, ...seat, roles: [], locationPaths: new Map() }) !== null,
    )
    .map((seat) => ({
      projectId: seat.projectId,
      name: seat.projectName,
      code: seat.projectCode,
      partyType: seat.partyType,
      suspended: seat.participantStatus === 'suspended',
    }));
}

/**
 * What a signed-in person can open (design `auth-session-slice-2.md`, slice 2b). A seat appears
 * only if `principalFor` accepts it, so the screens never offer what a route would refuse.
 */
export class SessionProjectService implements ProfileReader {
  constructor(
    private readonly deps: {
      readonly participations: ParticipationRepository;
      readonly database: Database;
      readonly sessions: SessionService;
      readonly removed: RemovedUserSessions;
    },
  ) {}

  find(tenantId: string, userId: string) {
    return readInTenant(this.deps.database, tenantId, (tx) =>
      this.deps.participations.findProfile(tx, userId),
    );
  }

  async companyPermissions(tenantId: string, userId: string, organisationId: string) {
    const grant = await readInTenant(this.deps.database, tenantId, (tx) =>
      this.deps.participations.findCompanyGrant(tx, userId, organisationId),
    );
    return grant === null
      ? []
      : heldCompanyPermissions(companySeatFor({ tenantId, userId, organisationId }, grant));
  }

  /** The projects of the chosen company; none while a person of several has not chosen. */
  async list(session: ActiveSession, caller: CallerContext): Promise<SessionProject[]> {
    const { tenantId, userId } = seatedUser(session);
    if (tenantId === null || userId === null) return [];
    const { value: seats } = await this.asLiveUser(session, caller, async (tx, profile) => {
      const organisationId = profile && activeOrganisation(session.record, profile);
      return organisationId === null
        ? []
        : this.deps.participations.listSeats(tx, userId, organisationId);
    });
    return seatedProjects(tenantId, userId, seats);
  }

  /** One seat with what it permits. Any reason it is not the caller's answers the same 404. */
  async describe(
    session: ActiveSession,
    caller: CallerContext,
    projectId: unknown,
  ): Promise<ProjectDetail> {
    const { tenantId, userId } = seatedUser(session);
    const id = z.uuid().safeParse(projectId);
    if (tenantId === null || userId === null || !id.success) throw notFound();
    const { value } = await this.asLiveUser(session, caller, async (tx) => ({
      seat: await this.deps.participations.loadParticipation(tx, tenantId, userId, id.data),
      label: await this.deps.participations.findProjectLabel(tx, id.data),
    }));
    const { seat, label } = value;
    const principal = seat === null ? null : principalFor(seat)?.principal;
    if (seat === null || principal == null || label === null) throw notFound();
    return {
      projectId: id.data,
      name: label.name,
      code: label.code,
      partyType: seat.partyType,
      suspended: principal.suspended === true,
      organisationId: principal.orgId,
      permissions: heldPermissions(principal, id.data),
    };
  }

  /** The person and the company they act for now; 404 while a company is not chosen. */
  async actingAs(session: ActiveSession, caller: CallerContext) {
    const { tenantId, userId } = seatedUser(session);
    if (tenantId === null || userId === null) throw notFound();
    const { profile } = await this.asLiveUser(session, caller, () => Promise.resolve(null));
    const organisationId = activeOrganisation(session.record, profile);
    if (organisationId === null) throw notFound();
    return { tenantId, userId, organisationId };
  }

  /** Accepts only a company the person is an active member of. */
  async chooseOrganisation(
    session: ActiveSession,
    caller: CallerContext,
    organisationId: string,
  ): Promise<void> {
    const { profile } = await this.asLiveUser(session, caller, () => Promise.resolve(null));
    if (!profile.organisations.some((own) => own.organisationId === organisationId)) {
      throw notFound();
    }
    if (!(await this.deps.sessions.chooseOrganisation(session.hash, organisationId))) {
      const reason = await this.deps.sessions.revocationReason(session.hash);
      throw reason === null ? new NotSignedInError() : new SessionRevokedError(reason);
    }
  }

  /**
   * Every answer of this service comes through here: the profile and the caller's read in one
   * transaction, and a user who was removed loses the session before anything is returned.
   */
  private async asLiveUser<T>(
    session: ActiveSession,
    caller: CallerContext,
    read: (tx: TenantTransaction, profile: StoredProfile | null) => Promise<T>,
  ): Promise<{ readonly profile: StoredProfile; readonly value: T }> {
    const { tenantId, userId } = seatedUser(session);
    if (tenantId === null || userId === null) throw notFound();
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => {
      const profile = await this.deps.participations.findProfile(tx, userId);
      return { profile, value: await read(tx, profile) };
    });
    const { profile, value } = found;
    if (profile === null) {
      return this.deps.removed.end(session, tenantId, caller);
    }
    return { profile, value };
  }
}

/** More seats than the list's stated bound: a fault to look at, never a silently shorter list. */
class TooManySeatsError extends Error {
  constructor() {
    super(`One person has more than ${String(MAX_SESSION_PROJECTS)} seats in one company.`);
    this.name = 'TooManySeatsError';
  }
}

function seatedUser(session: ActiveSession) {
  return { tenantId: session.record.activeTenantId, userId: session.record.userId };
}
