import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import {
  AllowedWhileSuspended,
  CompanyRoute,
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
} from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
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
  companyIdParamSchema,
  type Company,
  type CompanyList,
  createCompanyRoute,
  type CreateCompany,
  createCompanySchema,
  invitationIdParamSchema,
  type InvitationList,
  inviteMemberRoute,
  inviteMemberSchema,
  type InviteMember,
  type IssuedInvitationAnswer,
  listCompaniesQuerySchema,
  listCompaniesRoute,
  listCompanyMembersRoute,
  listInvitationsRoute,
  type ListQuery,
  type MemberList,
  membershipIdParamSchema,
  removeMemberRoute,
  renewInvitationRoute,
  renewInvitationSchema,
  type RenewInvitation,
  withdrawInvitationRoute,
} from './company.contract.js';
import { companyRegisterResource, namedCompanyResource } from './company.resource.js';
import type { PeopleActor } from './services/company-access.js';
import {
  CompanyInvitationService,
  InvitationLimitError,
  type Issued,
} from './services/company-invitation.service.js';
import { CompanyMemberService } from './services/company-member.service.js';
import { CompanyRegisterService } from './services/company-register.service.js';
import { UserService } from './services/user.service.js';

const companyPipe = new ZodValidationPipe(companyIdParamSchema);
const invitationPipe = new ZodValidationPipe(invitationIdParamSchema);
const membershipPipe = new ZodValidationPipe(membershipIdParamSchema);
const queryPipe = new ZodValidationPipe(listCompaniesQuerySchema);

function actorOf(request: FastifyRequest): PeopleActor {
  const { company } = request as FastifyRequest & PrincipalRequest;
  const principal = getRequestPrincipal(request);
  // The guard has answered 401 and 404 before a handler runs.
  if (principal === undefined) throw new Error('A company route has no principal.');
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
    // `tenant_admin` is a host-only role: `companyRolesFor` drops it for a guest company.
    isHostAdmin: company?.roles.includes('tenant_admin') === true,
  };
}

interface Command {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly route: RouteContract;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly body: unknown;
  /** For an invitation: the invited company's rows hold the person's key. */
  readonly scope?: RequestScope;
}

/** HTTP transport of the register of companies and of who may sign in for each. */
@Controller()
export class CompanyController {
  constructor(
    @Inject(CompanyRegisterService) private readonly register: CompanyRegisterService,
    @Inject(CompanyInvitationService) private readonly invitationService: CompanyInvitationService,
    @Inject(CompanyMemberService) private readonly memberService: CompanyMemberService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(UserService) private readonly users: UserService,
  ) {}

  @Route(listCompaniesRoute)
  @CompanyRoute()
  @RequirePermission('organisation:view', companyRegisterResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(queryPipe) query: ListQuery,
  ): Promise<CompanyList> {
    const list = await this.register.listCompanies(actorOf(request), query);
    this.link(reply, listCompaniesRoute.path, list.page);
    return list;
  }

  @Route(createCompanyRoute)
  @CompanyRoute()
  @RequirePermission('organisation:create', companyRegisterResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new ZodValidationPipe(createCompanySchema)) body: CreateCompany,
  ): Promise<Company> {
    const actor = actorOf(request);
    const command = { request, reply, route: createCompanyRoute, pathParams: {}, body };
    return this.once(command, (tx) => this.register.createIn(tx, actor, body));
  }

  @Route(inviteMemberRoute)
  @CompanyRoute()
  @RequirePermission('user:invite', namedCompanyResource)
  async invite(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('companyId', companyPipe) companyId: string,
    @Body(new ZodValidationPipe(inviteMemberSchema)) body: InviteMember,
  ): Promise<IssuedInvitationAnswer> {
    const actor = actorOf(request);
    const command = {
      request,
      reply,
      route: inviteMemberRoute,
      pathParams: { companyId },
      body,
      scope: this.users.invitationScope(actor.tenantId, companyId),
    };
    return this.issue(command, (tx) => this.invitationService.inviteIn(tx, actor, companyId, body));
  }

  @Route(renewInvitationRoute)
  @CompanyRoute()
  @RequirePermission('user:invite', namedCompanyResource)
  async renew(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('companyId', companyPipe) companyId: string,
    @Param('invitationId', invitationPipe) invitationId: string,
    @Body(new ZodValidationPipe(renewInvitationSchema)) body: RenewInvitation,
  ): Promise<IssuedInvitationAnswer> {
    const actor = actorOf(request);
    const command = {
      request,
      reply,
      route: renewInvitationRoute,
      pathParams: { companyId, invitationId },
      body,
      scope: this.users.invitationScope(actor.tenantId, companyId),
    };
    return this.issue(command, (tx) =>
      this.invitationService.renewIn(tx, actor, companyId, invitationId, body.email),
    );
  }

  @Route(listInvitationsRoute)
  @CompanyRoute()
  @RequirePermission('invitation:view', namedCompanyResource)
  async invitations(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('companyId', companyPipe) companyId: string,
    @Query(queryPipe) query: ListQuery,
  ): Promise<InvitationList> {
    const list = await this.invitationService.listInvitations(actorOf(request), companyId, query);
    this.link(reply, listInvitationsRoute.path.replace('{companyId}', companyId), list.page);
    return list;
  }

  @Route(withdrawInvitationRoute)
  @CompanyRoute()
  @AllowedWhileSuspended()
  @RequirePermission('invitation:revoke', namedCompanyResource)
  async withdraw(
    @Req() request: FastifyRequest,
    @Param('companyId', companyPipe) companyId: string,
    @Param('invitationId', invitationPipe) invitationId: string,
  ): Promise<{ invitationId: string }> {
    await this.invitationService.withdraw(actorOf(request), companyId, invitationId);
    return { invitationId };
  }

  @Route(listCompanyMembersRoute)
  @CompanyRoute()
  @RequirePermission('user:view', namedCompanyResource)
  async members(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('companyId', companyPipe) companyId: string,
    @Query(queryPipe) query: ListQuery,
  ): Promise<MemberList> {
    const list = await this.memberService.listMembers(actorOf(request), companyId, query);
    this.link(reply, listCompanyMembersRoute.path.replace('{companyId}', companyId), list.page);
    return list;
  }

  @Route(removeMemberRoute)
  @CompanyRoute()
  @AllowedWhileSuspended()
  @RequirePermission('user:suspend', namedCompanyResource)
  async remove(
    @Req() request: FastifyRequest,
    @Param('companyId', companyPipe) companyId: string,
    @Param('membershipId', membershipPipe) membershipId: string,
  ): Promise<{ membershipId: string }> {
    await this.memberService.removeMember(actorOf(request), companyId, membershipId);
    return { membershipId };
  }

  private link(
    reply: FastifyReply,
    path: string,
    { limit, nextCursor }: { limit: number; nextCursor: string | null },
  ): void {
    if (nextCursor !== null) reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
  }

  /**
   * An invitation. The link is added after the answer is stored, so the store never holds a token
   * and a repeated request answers without one.
   */
  private async issue(
    command: Command,
    work: (tx: TenantTransaction) => Promise<Issued>,
  ): Promise<IssuedInvitationAnswer> {
    const origin = this.config.auth?.publicOrigin;
    if (origin === undefined) throw new Error('An invitation needs the public origin.');
    let token: string | undefined;
    const answer = await this.once(command, async (tx): Promise<IssuedInvitationAnswer> => {
      const issued = await work(tx);
      token = issued.token;
      return {
        invitationId: issued.invitationId,
        membershipId: issued.membershipId,
        expiresAt: new Date(Date.now() + issued.expiresInSeconds * 1000).toISOString(),
      };
    });
    return token === undefined ? answer : { ...answer, link: `${origin}/invitation#${token}` };
  }

  private async once<Body>(
    { request, reply, route, pathParams, body, scope }: Command,
    work: (tx: TenantTransaction) => Promise<Body>,
  ): Promise<Body> {
    const actor = actorOf(request);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    try {
      const result = await this.idempotency.execute(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          key,
          fingerprint: fingerprintRequest({
            method: 'POST',
            routeTemplate: route.path,
            pathParams,
            body,
          }),
          ...(scope === undefined ? {} : { scope }),
        },
        async (tx) => ({
          status: 201,
          headers: { 'content-type': 'application/json' },
          body: await work(tx),
        }),
      );
      void reply.status(result.response.status).headers({
        ...result.response.headers,
        ...(result.replayed ? { 'idempotent-replayed': 'true' } : {}),
      });
      return result.response.body as Body;
    } catch (error) {
      if (error instanceof InvitationLimitError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }
}
