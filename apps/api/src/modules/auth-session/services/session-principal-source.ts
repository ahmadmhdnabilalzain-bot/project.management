import { PROBLEM_CODES } from '@pm/contracts';
import { z } from 'zod';
import type { PrincipalRequest, PrincipalSource } from '../../../platform/authz/index.js';
import type { Database } from '../../../platform/database/database.js';
import { isDatabaseUnavailable } from '../../../platform/database/unavailable.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { parseCookieHeader, SESSION_COOKIE } from '../domain/cookies.js';
import { checkCsrf } from '../domain/csrf.js';
import { ipHashOf, sidHashPrefix } from '../domain/ids.js';
import { principalFor, type SeatPrincipal } from '../domain/participation.js';
import { locationIdsOf } from '../domain/role-conditions.js';
import type { IdentityRepository } from '../repositories/identity.repository.js';
import type { ParticipationRepository } from '../repositories/participation.repository.js';
import type { TenantAuditChain } from '../ports/auth-audit.port.js';
import type { AuthAuditService } from './auth-audit.service.js';
import { CsrfRejectedError, NotSignedInError, SessionRevokedError } from './auth-errors.js';
import type { CallerContext } from './auth-flow.service.js';
import type { ActiveSession, SessionAccessService } from './session-access.service.js';
import type { SessionService } from './session.service.js';

const projectIdSchema = z.uuid();

const forbidden = (detail: string): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, detail);
/** One answer for every reason a project is not the caller's to see (D-04). */
const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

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
      readonly sessions: SessionService;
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

  async authenticate(request: PrincipalRequest): Promise<void> {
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
    const session = await this.deps.access.requireActive(sessionId, caller);
    const seat = await this.seatOf(session, request, caller);
    this.reportIgnoredRoles(seat.ignoredRoles);
    request.principal = seat.principal;
    request.scope = seat.scope;
  }

  /** A database that cannot be reached is a 503: nobody is signed out by an outage. */
  private async read<T>(
    tenantId: string,
    query: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.deps.database.withTenant(tenantId, query);
    } catch (error) {
      if (!isDatabaseUnavailable(error)) throw error;
      throw new DomainError(
        PROBLEM_CODES.serviceUnavailable,
        503,
        'The service is temporarily unavailable. Try again shortly.',
        { cause: error },
      );
    }
  }

  async recordSuspendedRead(request: PrincipalRequest, permission: string): Promise<void> {
    const { principal } = request;
    if (principal === undefined) return;
    await this.deps.chain.record(principal.tenantId, {
      name: 'auth.suspended.read',
      tenantId: principal.tenantId,
      userId: principal.userId,
      ipHash: ipHashOf(request.ip, this.deps.ipPepper),
      requestId: request.id,
      detail: { permission, path: request.url.split('?')[0] ?? '' },
    });
  }

  private reportIgnoredRoles(roleKeys: readonly string[]): void {
    const unreported = roleKeys.filter((key) => !this.reportedRoles.has(key));
    if (unreported.length === 0) return;
    for (const key of unreported) this.reportedRoles.add(key);
    this.deps.log.warn(
      { roleKeys: unreported },
      'Roles ignored: unknown key or conditions that cannot be applied',
    );
  }

  private async seatOf(
    session: ActiveSession,
    request: PrincipalRequest,
    caller: CallerContext,
  ): Promise<SeatPrincipal> {
    const { activeTenantId: tenantId, identityId } = session.record;
    if (tenantId === null) {
      throw forbidden('No company account is selected for this session.');
    }
    const { projectId } = request.params as { projectId?: string };
    const project = projectIdSchema.safeParse(projectId);

    const found = await this.read(tenantId, async (tx) => {
      const userId = await this.deps.identities.findUserIdInTenant(tx, identityId);
      if (userId === null || !project.success) {
        return { userId, seat: null };
      }
      const stored = await this.deps.participations.findSeat(tx, tenantId, userId, project.data);
      if (stored === null) {
        return { userId, seat: null };
      }
      const locationPaths = await this.deps.participations.findLocationPaths(
        tx,
        project.data,
        locationIdsOf(stored.roles),
      );
      return { userId, seat: { ...stored, locationPaths } };
    });

    if (found.userId === null) {
      await this.endSession(session, tenantId, caller);
      throw new SessionRevokedError('user_disabled');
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

  /** A removed user keeps no session: the next request learns why. */
  private async endSession(
    session: ActiveSession,
    tenantId: string,
    caller: CallerContext,
  ): Promise<void> {
    await this.deps.sessions.revoke(session.hash, session.record, 'user_disabled');
    await this.deps.audit.record({
      name: 'auth.session.revoked',
      sidHash: sidHashPrefix(session.hash),
      identityId: session.record.identityId,
      tenantId,
      userId: session.record.userId,
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { reason: 'user_disabled' },
    });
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
