import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AllowedWhileSuspended,
  CompanyRoute,
  getRequestPrincipal,
  RequirePermission,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import {
  type AppointCompanyRole,
  appointCompanyRoleSchema,
  appointRoleRoute,
  type CompanyMember,
  type CompanyMemberList,
  listMembersQuerySchema,
  type ListMembersQuery,
  listMembersRoute,
  membershipIdParamSchema,
  organisationIdParamSchema,
  removeRoleRoute,
  type StaffRole,
  staffRoleSchema,
} from './company-role.contract.js';
import { companyMembersResource } from './company-role.resource.js';
import { type CompanyActor, CompanyRoleService } from './services/company-role.service.js';

const organisationPipe = new ZodValidationPipe(organisationIdParamSchema);
const membershipPipe = new ZodValidationPipe(membershipIdParamSchema);

function actorOf(request: FastifyRequest): CompanyActor {
  const principal = getRequestPrincipal(request);
  // The guard has answered 401 and 404 before a handler runs.
  if (principal === undefined) throw new Error('A company route has no principal.');
  return { tenantId: principal.tenantId, userId: principal.userId, orgId: principal.orgId };
}

/** HTTP transport for the members of a company and their staff roles. */
@Controller()
export class CompanyRoleController {
  constructor(
    @Inject(CompanyRoleService) private readonly service: CompanyRoleService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listMembersRoute)
  @CompanyRoute()
  @RequirePermission('user:view', companyMembersResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) organisationId: string,
    @Query(new ZodValidationPipe(listMembersQuerySchema)) query: ListMembersQuery,
  ): Promise<CompanyMemberList> {
    const list = await this.service.list(actorOf(request), query);
    const { limit, nextCursor } = list.page;
    if (nextCursor !== null) {
      const path = listMembersRoute.path.replace('{organisationId}', organisationId);
      reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
    }
    return list;
  }

  @Route(appointRoleRoute)
  @CompanyRoute()
  @RequirePermission('role:assign', companyMembersResource)
  async appoint(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) organisationId: string,
    @Param('membershipId', membershipPipe) membershipId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(appointCompanyRoleSchema)) body: AppointCompanyRole,
  ): Promise<CompanyMember> {
    const actor = actorOf(request);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const expected = parseIfMatch(ifMatch);
    const result = await this.idempotency.execute(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        key,
        // The path names the company, and the guard admits that company only, so a stored
        // answer is never replayed to another one.
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: appointRoleRoute.path,
          pathParams: { organisationId, membershipId },
          body,
        }),
      },
      async (tx) => {
        const member = await this.service.appointIn(
          tx,
          actor,
          membershipId,
          expected,
          body.roleKey,
        );
        return {
          status: 201,
          headers: {
            etag: formatRowVersionEtag(member.rowVersion),
            'content-type': 'application/json',
          },
          body: member,
        };
      },
    );
    void reply.status(result.response.status).headers({
      ...result.response.headers,
      ...(result.replayed ? { 'idempotent-replayed': 'true' } : {}),
    });
    return result.response.body as CompanyMember;
  }

  @Route(removeRoleRoute)
  @CompanyRoute()
  @AllowedWhileSuspended()
  @RequirePermission('role:assign', companyMembersResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId', organisationPipe) _organisationId: string,
    @Param('membershipId', membershipPipe) membershipId: string,
    @Param('roleKey', new ZodValidationPipe(staffRoleSchema)) roleKey: StaffRole,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<CompanyMember> {
    const member = await this.service.remove(
      actorOf(request),
      membershipId,
      parseIfMatch(ifMatch),
      roleKey,
    );
    void reply.header('etag', formatRowVersionEtag(member.rowVersion));
    return member;
  }
}
