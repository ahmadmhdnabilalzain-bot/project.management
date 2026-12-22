import { Controller, HttpCode, Inject, Req, Res } from '@nestjs/common';
import {
  chooseOrganisationBodySchema,
  chooseOrganisationRoute,
  getProjectRoute,
  listProjectsRoute,
  type ProjectDetail,
  type ProjectListResponse,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { Public } from '../../platform/authz/public.decorator.js';
import { Route } from '../../platform/http/route.decorator.js';
import { AuthRequestChecks, noStore } from './auth-request-checks.js';
import { parseCookieHeader, SESSION_COOKIE } from './domain/cookies.js';
import { sidHashPrefix } from './domain/ids.js';
import { AuthAuditService } from './services/auth-audit.service.js';
import type { LimitedEndpoint } from './services/rate-limiter.js';
import { SessionAccessService } from './services/session-access.service.js';
import { SessionProjectService } from './services/session-project.service.js';
import { SessionService } from './services/session.service.js';

/**
 * What the signed-in person can open. `@Public()` to the policy guard because no project is in
 * play yet: each handler requires an active session itself.
 */
@Controller()
export class AccountController {
  constructor(
    @Inject(SessionAccessService) private readonly access: SessionAccessService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SessionProjectService) private readonly projects: SessionProjectService,
    @Inject(AuthRequestChecks) private readonly checks: AuthRequestChecks,
    @Inject(AuthAuditService) private readonly audit: AuthAuditService,
  ) {}

  @Public()
  @Route(listProjectsRoute)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ProjectListResponse> {
    const { session, caller } = await this.signedIn('projects', request, reply);
    return { projects: await this.projects.list(session, this.access, caller) };
  }

  @Public()
  @Route(getProjectRoute)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ProjectDetail> {
    const { session } = await this.signedIn('projects', request, reply);
    const { projectId } = request.params as { projectId?: string };
    return this.projects.describe(session, projectId);
  }

  @Public()
  @HttpCode(200)
  @Route(chooseOrganisationRoute)
  async choose(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<z.infer<typeof chooseOrganisationBodySchema>> {
    await this.checks.requireCsrf(request, this.checks.callerOf(request));
    const { session, caller } = await this.signedIn('organisation', request, reply);
    const body = chooseOrganisationBodySchema.parse(request.body);
    await this.projects.chooseOrganisation(session, this.sessions, body.organisationId);
    await this.audit.record({
      name: 'auth.organisation.chosen',
      sidHash: sidHashPrefix(session.hash),
      ...(session.record.activeTenantId === null
        ? {}
        : { tenantId: session.record.activeTenantId }),
      ...(session.record.userId === null ? {} : { userId: session.record.userId }),
      ipHash: caller.ipHash,
      requestId: caller.requestId,
      detail: { organisationId: body.organisationId },
    });
    return body;
  }

  private async signedIn(endpoint: LimitedEndpoint, request: FastifyRequest, reply: FastifyReply) {
    const caller = this.checks.callerOf(request);
    const sid = parseCookieHeader(request.headers.cookie).get(SESSION_COOKIE);
    await this.checks.limit(endpoint, caller, request, sid, reply);
    noStore(reply);
    return { session: await this.access.requireActive(sid, caller), caller };
  }
}
