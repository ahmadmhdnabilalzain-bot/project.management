import { MAX_SESSION_PROJECTS, PROBLEM_CODES } from '@pm/contracts';
import { companyPrincipals, companyRolesFor, type PartyType } from '@pm/policy';
import { z } from 'zod';
import type {
  PrincipalRequest,
  PrincipalSource,
  RouteKind,
} from '../../../platform/authz/index.js';
import type { Database } from '../../../platform/database/database.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { parseCookieHeader, SESSION_COOKIE } from '../domain/cookies.js';
import { checkCsrf } from '../domain/csrf.js';
import { requireSameWriter } from '../domain/same-writer.js';
import { ipHashOf } from '../domain/ids.js';
import { companySeatFor } from '../domain/company.js';
import { activeOrganisation } from '../domain/organisation.js';
import { type Participation, principalFor, type SeatPrincipal } from '../domain/participation.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import type {
  ParticipationRepository,
  StoredCompanyGrant,
} from '../repositories/participation.repository.js';
import type { TenantAuditChain } from '../ports/auth-audit.port.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { CsrfRejectedError, NotSignedInError } from './auth-errors.js';
import type { CallerContext } from './auth-flow.service.js';
import type { RemovedUserSessions } from './removed-user-sessions.js';
import { readInTenant } from './tenant-read.js';
import type { ActiveSession, SessionAccessService } from './session-access.service.js';

const projectIdSchema = z.uuid();
/** Sent by the web app with a request a timer made. */
const BACKGROUND_HEADER = 'x-pm-background';

const forbidden = (detail: string): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, detail);
/** One answer for every reason a project is not the caller's to see (D-04). */
const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

/** The type demands a party class; with no assignment it is never consulted for a right. */
const NO_PARTY: PartyType = 'other';

/** Path parameters that say where the caller is, not which record was read. */
const SCOPE_PARAMETERS: ReadonlySet<string> = new Set(['projectId', 'organisationId']);

/**
 * The record of a read, from the last record id of the route. It comes from the route parameters
 * only, never from the body or the query. The type says what the id is: `attachmentId` is an
 * `attachment`, and a `revisionId` is a revision of the permission's resource (`drawing_revision`).
 */
function recordTaken(
  params: unknown,
  permission: string,
): { type: string; id: string } | undefined {
  const last = Object.entries((params ?? {}) as Record<string, unknown>)
    .filter(
      ([name, value]) => !SCOPE_PARAMETERS.has(name) && projectIdSchema.safeParse(value).success,
    )
    .at(-1);
  if (last === undefined) return undefined;
  const [name, id] = last as [string, string];
  const kind = name
    .replace(/Id$/, '')
    .replaceAll(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase();
  const [resource] = permission.split(':');
  return { type: kind === 'revision' ? `${resource}_revision` : kind, id };
}

function tenantOf(session: ActiveSession): string {
  const { activeTenantId } = session.record;
  if (activeTenantId === null) {
    throw forbidden('No company account is selected for this session.');
  }
  return activeTenantId;
}

/**
 * The session cookie as the principal of a business route (ADR-0011 D8, design
 * `auth-session-slice-2.md` section 2.1). Nothing about rights is cached in the session: the
 * user, seat and roles are read on every request, so a change applies at once.
 */
export class SessionPrincipalSource implements PrincipalSource {
  /** Role keys already reported by this process: one line each, not one per request. */
  private readonly reportedRoles = new Set<string>();

  constructor(
    private readonly deps: {
      readonly access: SessionAccessService;
      readonly removed: RemovedUserSessions;
      readonly identities: IdentityRepository;
      readonly participations: ParticipationRepository;
      readonly database: Database;
      readonly audit: AuthAuditService;
      /** Written directly, so that a failure reaches the caller instead of only the log. */
      readonly chain: TenantAuditChain;
      readonly publicOrigin: string;
      readonly ipPepper: string;
      readonly log: { warn(fields: Record<string, unknown>, message: string): void };
    },
  ) {}

  async authenticate(request: PrincipalRequest, route: RouteKind): Promise<void> {
    await this.identify(request, route);
    requireSameWriter(request);
  }

  private async identify(request: PrincipalRequest, route: RouteKind): Promise<void> {
    const { ownData, company, reference, bidder } = route;
    // The bearer path is not built. It must never fall through to the cookie (D8).
    if (request.headers.authorization !== undefined) {
      throw new NotSignedInError();
    }
    const sessionId = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    if (sessionId === undefined || sessionId === '') {
      return;
    }
    const caller = { ipHash: ipHashOf(request.ip, this.deps.ipPepper), requestId: request.id };
    await this.requireCsrf(request, caller);
    // A client can only shorten its own session with this: nothing else changes.
    const isBackground = request.headers[BACKGROUND_HEADER] === '1';
    const session = await this.deps.access.requireActive(sessionId, caller, { isBackground });
    if (company) {
      // `reference` here: the route's refusals follow a reference list, so the seats are read too.
      await this.actForCompany(request, session, caller, reference);
      return;
    }
    if (reference) {
      await this.actForReference(request, session, caller);
      return;
    }
    if (ownData || bidder) {
      const { companies: _count, ...own } = await this.ownPrincipal(session, caller);
      if (own.orgId === null) throw forbidden('Choose a company first.');
      request.principal = { ...own, orgId: own.orgId };
      return;
    }
    const seat = await this.seatOf(session, request, caller);
    this.reportIgnoredRoles(seat.ignoredRoles);
    request.principal = seat.principal;
    request.scope = seat.scope;
  }

  async recordSuspendedRead(request: PrincipalRequest, permission: string): Promise<void> {
    const { principal } = request;
    if (principal === undefined) return;
    const record = recordTaken(request.params, permission);
    await this.deps.chain.record(principal.tenantId, {
      name: 'auth.suspended.read',
      tenantId: principal.tenantId,
      userId: principal.userId,
      ipHash: ipHashOf(request.ip, this.deps.ipPepper),
      requestId: request.id,
      ...(record === undefined ? {} : { record }),
      detail: { permission, path: request.url.split('?')[0] ?? '' },
    });
  }

  private reportIgnoredRoles(roleKeys: readonly string[]): void {
    const unreported = roleKeys.filter((key) => !this.reportedRoles.has(key));
    if (unreported.length === 0) return;
    for (const key of unreported) this.reportedRoles.add(key);
    this.deps.log.warn(
      { roleKeys: unreported },
      'Roles ignored: unknown or company key, or conditions that cannot be applied',
    );
  }

  private async seatOf(
    session: ActiveSession,
    request: PrincipalRequest,
    caller: CallerContext,
  ): Promise<SeatPrincipal> {
    const { identityId } = session.record;
    const tenantId = tenantOf(session);
    const { projectId } = request.params as { projectId?: string };
    const project = projectIdSchema.safeParse(projectId);

    const found = await readInTenant(this.deps.database, tenantId, async (tx) => {
      const userId = await this.deps.identities.findUserIdInTenant(tx, identityId);
      const seat =
        userId === null || !project.success
          ? null
          : await this.deps.participations.loadParticipation(tx, tenantId, userId, project.data);
      return { userId, seat };
    });

    if (found.userId === null) {
      return this.deps.removed.end(session, tenantId, caller);
    }
    if (projectId === undefined) {
      throw forbidden('You are not permitted to perform this action.');
    }
    const principal = found.seat === null ? null : principalFor(found.seat);
    if (principal === null) {
      throw notFound();
    }
    return principal;
  }

  /**
   * For a company route: the chosen company and the roles held in it. An `organisationId` in the
   * path must be that company; another one answers as if it did not exist.
   */
  private async actForCompany(
    request: PrincipalRequest,
    session: ActiveSession,
    caller: CallerContext,
    withSeats: boolean,
  ): Promise<void> {
    const { companies, ...own } = await this.ownPrincipal(session, caller);
    const { tenantId, userId, orgId } = own;
    if (companies === 0) {
      throw new DomainError(PROBLEM_CODES.noAccess, 403, 'You have no access to a company.');
    }
    if (orgId === null) {
      throw new DomainError(PROBLEM_CODES.companyNotChosen, 409, 'Choose a company first.');
    }
    const { organisationId } = request.params as { organisationId?: string };
    if (organisationId !== undefined && organisationId !== orgId) {
      throw notFound();
    }
    const { grant, seats } = await readInTenant(this.deps.database, tenantId, async (tx) => ({
      grant: await this.deps.participations.findCompanyGrant(tx, userId, orgId),
      seats: withSeats
        ? await this.deps.participations.listParticipations(tx, tenantId, userId, orgId)
        : [],
    }));
    if (grant === null) {
      throw notFound();
    }
    if (grant.awaitingAppointment === true) {
      throw forbidden(
        "Your company is not appointed to a project. The host's administrator appoints it; then your company roles count.",
      );
    }
    request.principal = {
      ...own,
      orgId,
      suspended: own.suspended || grant.suspended,
      ...(grant.tenantOwned ? { hostTenant: true } : {}),
    };
    if (withSeats) this.addReferenceView(request, grant, seats);
    request.company = companySeatFor({ tenantId, userId, organisationId: orgId }, grant);
  }

  /**
   * For a shared reference list (`@RequireReference`, reads only): the acting company's roles,
   * and each live seat of that company as a principal of its own. This widens nothing: these
   * lists hold no project or company data, and `decideReference` reads them for one question,
   * whether the person holds the permission anywhere, with an explicit deny winning.
   */
  private async actForReference(
    request: PrincipalRequest,
    session: ActiveSession,
    caller: CallerContext,
  ): Promise<void> {
    const { companies: _count, ...own } = await this.ownPrincipal(session, caller);
    const { tenantId, userId, orgId } = own;
    if (orgId === null) throw forbidden('Choose a company first.');
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => ({
      grant: await this.deps.participations.findCompanyGrant(tx, userId, orgId),
      seats: await this.deps.participations.listParticipations(tx, tenantId, userId, orgId),
    }));
    request.principal = {
      ...own,
      orgId,
      ...(found.grant?.tenantOwned === true ? { hostTenant: true } : {}),
    };
    this.addReferenceView(request, found.grant, found.seats);
  }

  /** What `decideReference` judges: the company roles on the principal, and one per seat. */
  private addReferenceView(
    request: PrincipalRequest,
    grant: StoredCompanyGrant | null,
    participations: readonly Participation[],
  ): void {
    const { principal } = request;
    if (principal === undefined) return;
    if (participations.length > MAX_SESSION_PROJECTS) {
      this.deps.log.warn(
        { seats: participations.length, limit: MAX_SESSION_PROJECTS },
        'More seats than the limit: the rest are not read for a reference list',
      );
    }
    const seats = participations
      .slice(0, MAX_SESSION_PROJECTS)
      .flatMap((seat) => principalFor(seat) ?? []);
    this.reportIgnoredRoles(seats.flatMap((seat) => seat.ignoredRoles));
    request.principal = {
      ...principal,
      assignments: companyRolesFor(grant?.tenantOwned === true, grant?.roleKeys ?? []).map(
        (roleId) => ({ roleId, scope: { level: 'tenant' as const } }),
      ),
    };
    const { tenantId, userId, orgId: organisationId } = principal;
    // A company role that belongs to some party types only (the staff roles) is judged with the
    // company's own types: the principal above acts for no project, so it has no party class.
    const company =
      grant === null
        ? []
        : companyPrincipals(companySeatFor({ tenantId, userId, organisationId }, grant));
    request.referenceSeats = [...company, ...seats.map((seat) => seat.principal)];
  }

  /**
   * For a route over the caller's own data: no project, so no seat and no role. It can permit
   * nothing but what membership itself grants, which the guard checks on every request.
   */
  private async ownPrincipal(session: ActiveSession, caller: CallerContext) {
    const { identityId } = session.record;
    const tenantId = tenantOf(session);
    const found = await readInTenant(this.deps.database, tenantId, async (tx) => {
      const userId = await this.deps.identities.findUserIdInTenant(tx, identityId);
      if (userId === null) return null;
      const profile = await this.deps.participations.findProfile(tx, userId);
      if (profile === null) return null;
      const orgId = activeOrganisation(session.record, profile);
      const seats =
        orgId === null ? [] : await this.deps.participations.listSeats(tx, userId, orgId);
      return { userId, orgId, seats, companies: profile.organisations.length };
    });
    if (found === null) {
      return this.deps.removed.end(session, tenantId, caller);
    }
    const { userId, orgId, companies } = found;
    // A seat that gives no access says nothing about suspension.
    const giving = found.seats.filter(
      (seat) =>
        principalFor({ tenantId, userId, ...seat, roles: [], locationPaths: new Map() }) !== null,
    );
    return {
      userId,
      tenantId,
      orgId,
      /** How many companies the person is a member of: none is not the same as none chosen. */
      companies,
      // Suspended everywhere: it may read its own data and change none of it (RULINGS §15).
      suspended:
        giving.length > 0 && giving.every((seat) => seat.participantStatus === 'suspended'),
      partyType: NO_PARTY,
      assignments: [],
    };
  }

  private async requireCsrf(request: PrincipalRequest, caller: CallerContext): Promise<void> {
    const reason = checkCsrf({
      method: request.method,
      headers: request.headers,
      publicOrigin: this.deps.publicOrigin,
    });
    if (reason !== null) {
      await this.deps.audit.record({
        name: 'auth.csrf.rejected',
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { reason },
      });
      throw new CsrfRejectedError(reason);
    }
  }
}
