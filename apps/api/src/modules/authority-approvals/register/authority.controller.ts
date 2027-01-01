import {
  acceptAuthorityDocumentRoute,
  type AuthorityChoices,
  getAuthorityChoicesRoute,
  type AuthorityDocument,
  type AuthorityDocumentRequest,
  authorityDocumentRequestSchema,
  AUTHORITY_GATES,
  type AuthorityGateList,
  type AuthorityGateResult,
  type AuthorityProfileSave,
  authorityProfileSaveSchema,
  type AuthorityProfileView,
  type AuthorityRefreshResult,
  type AuthorityRequirement,
  type AuthorityRequirementList,
  type AuthorityRequirementPatch,
  authorityRequirementPatchSchema,
  type AuthorityWaiverRequest,
  authorityWaiverRequestSchema,
  getAuthorityGateRoute,
  getAuthorityProfileRoute,
  getAuthorityRequirementRoute,
  type ListAuthorityRequirementsQuery,
  listAuthorityDocumentsRoute,
  listAuthorityGatesRoute,
  listAuthorityRequirementsQuerySchema,
  listAuthorityRequirementsRoute,
  patchAuthorityRequirementRoute,
  putAuthorityProfileRoute,
  refreshAuthorityRequirementsRoute,
  requestAuthorityWaiverRoute,
  uploadAuthorityDocumentRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { type Caller, isHostOfficer, may, registerRoute } from './authority.access.js';
import { forbidden, requirementNotFound } from './authority.errors.js';
import { AuthorityChoiceReads } from './authority-choices.read.js';
import { AuthorityProfileService } from './authority-profile.service.js';
import { AuthorityRegisterCommands, type Answered } from './authority-register.commands.js';
import { AuthorityRegisterReads } from './authority-register.read.js';
import { AuthorityRegisterService } from './authority-register.service.js';
import { AuthorityWaiverService } from './authority-waiver.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const gatePipe = z.enum(AUTHORITY_GATES);

const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header.join(',') : header;
};

const optionalIfMatch = (request: FastifyRequest): number | undefined =>
  request.headers['if-match'] === undefined ? undefined : parseIfMatch(request.headers['if-match']);

/** Identify the caller, open the scope, call the service. */
@Controller()
export class AuthorityController {
  constructor(
    @Inject(AuthorityProfileService) private readonly profiles: AuthorityProfileService,
    @Inject(AuthorityRegisterReads) private readonly reads: AuthorityRegisterReads,
    @Inject(AuthorityRegisterService) private readonly service: AuthorityRegisterService,
    @Inject(AuthorityWaiverService) private readonly waivers: AuthorityWaiverService,
    @Inject(AuthorityRegisterCommands) private readonly commands: AuthorityRegisterCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(AuthorityChoiceReads) private readonly choiceReads: AuthorityChoiceReads,
  ) {}

  @Route(getAuthorityChoicesRoute)
  @RequirePermission('noc:view', registerRoute)
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AuthorityChoices> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.choiceReads.choices(tx, caller));
  }

  @Route(getAuthorityProfileRoute)
  @RequirePermission('noc:view', registerRoute)
  async profile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AuthorityProfileView> {
    const { scope } = this.callerOf(request, projectId);
    const view = await this.database.withScope(scope, (tx) => this.profiles.read(tx, projectId));
    if (view.rowVersion > 0) reply.header('etag', formatRowVersionEtag(view.rowVersion));
    return view;
  }

  /** A senior seat of the host: the service says which. */
  @Route(putAuthorityProfileRoute)
  @AuthorisedInService()
  async saveProfile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(authorityProfileSaveSchema)) body: AuthorityProfileSave,
  ): Promise<AuthorityProfileView> {
    const { caller, scope } = this.callerOfRegister(request, projectId);
    const expected = optionalIfMatch(request);
    const view = await this.database.withScope(scope, (tx) =>
      this.profiles.save(tx, caller, expected, body),
    );
    // The facts are what the rules read, so the list follows them at once (design §2.4). The facts
    // are committed by now: a failure here is reported, and "refresh" runs it again.
    await this.profiles.refresh(caller, scope);
    reply.header('etag', formatRowVersionEtag(view.rowVersion));
    return view;
  }

  @Route(refreshAuthorityRequirementsRoute)
  @AuthorisedInService()
  @HttpCode(200)
  refresh(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AuthorityRefreshResult> {
    const { caller, scope } = this.callerOfRegister(request, projectId);
    return this.profiles.refresh(caller, scope);
  }

  @Route(listAuthorityRequirementsRoute)
  @RequirePermission('noc:view', registerRoute)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listAuthorityRequirementsQuerySchema))
    query: ListAuthorityRequirementsQuery,
  ): Promise<AuthorityRequirementList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const items = await this.database.withScope(scope, (tx) => this.reads.list(tx, caller, query));
    return { items, mayRefresh: isHostOfficer(caller) };
  }

  @Route(getAuthorityRequirementRoute)
  @RequirePermission('noc:view', registerRoute)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
  ): Promise<AuthorityRequirement> {
    const { caller, scope } = this.callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, requirementId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(listAuthorityDocumentsRoute)
  @RequirePermission('noc:view', registerRoute)
  async documents(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
  ): Promise<{ items: AuthorityDocument[] }> {
    const { scope } = this.callerOf(request, projectId);
    const items = await this.database.withScope(scope, (tx) =>
      this.reads.documents(tx, projectId, requirementId),
    );
    return { items };
  }

  /** The host, or the obtaining company: which of the two depends on the row. */
  @Route(patchAuthorityRequirementRoute)
  @AuthorisedInService()
  async patch(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
    @Body(new ZodValidationPipe(authorityRequirementPatchSchema)) body: AuthorityRequirementPatch,
  ): Promise<AuthorityRequirement> {
    const { caller, scope } = this.callerOfRegister(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.service.patch(tx, caller, { id: requirementId, expectedRowVersion }, body);
      return this.reads.detail(tx, caller, requirementId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(uploadAuthorityDocumentRoute)
  @RequirePermission('noc:create', registerRoute)
  async upload(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
    @Body(new ZodValidationPipe(authorityDocumentRequestSchema)) body: AuthorityDocumentRequest,
  ): Promise<AuthorityRequirement> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        routeTemplate: uploadAuthorityDocumentRoute.path,
        requirementId,
        body,
        authorise: () => {
          this.service.assertMayUpload(caller);
        },
        work: (tx) => this.service.upload(tx, caller, requirementId, body),
      }),
    );
  }

  @Route(acceptAuthorityDocumentRoute)
  @RequirePermission('noc:accept', registerRoute)
  async accept(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
  ): Promise<AuthorityRequirement> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        routeTemplate: acceptAuthorityDocumentRoute.path,
        requirementId,
        body: { expectedRowVersion },
        authorise: () => {
          this.service.assertMayAccept(caller);
        },
        work: (tx) => this.service.accept(tx, caller, { id: requirementId, expectedRowVersion }),
      }),
    );
  }

  /** The host, or the obtaining company: which of the two depends on the row. */
  @Route(requestAuthorityWaiverRoute)
  @AuthorisedInService()
  async requestWaiver(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('requirementId', idPipe) requirementId: string,
    @Body(new ZodValidationPipe(authorityWaiverRequestSchema)) body: AuthorityWaiverRequest,
  ): Promise<AuthorityRequirement> {
    const { caller, scope } = this.callerOfRegister(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const actor = {
      userId: caller.principal.userId,
      organisationId: caller.principal.orgId,
      participantId: scope.participantId ?? '',
    };
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        routeTemplate: requestAuthorityWaiverRoute.path,
        requirementId,
        body: { ...body, expectedRowVersion },
        // Who may ask depends on the row, which the command checks under its lock.
        authorise: () => undefined,
        work: (tx) =>
          this.waivers.request(
            tx,
            caller,
            { id: requirementId, expectedRowVersion, actor },
            body.reason,
          ),
      }),
    );
  }

  @Route(listAuthorityGatesRoute)
  @RequirePermission('noc:view', registerRoute)
  async gates(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<AuthorityGateList> {
    const { scope } = this.callerOf(request, projectId);
    const items = await this.database.withScope(scope, (tx) => this.reads.gates(tx, projectId));
    return { items };
  }

  @Route(getAuthorityGateRoute)
  @RequirePermission('noc:view', registerRoute)
  async gate(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('gateKey') gateKey: string,
  ): Promise<AuthorityGateResult> {
    const { scope } = this.callerOf(request, projectId);
    const gate = gatePipe.safeParse(gateKey);
    if (!gate.success) throw requirementNotFound();
    return this.database.withScope(scope, (tx) => this.reads.gate(tx, projectId, gate.data));
  }

  private answer(reply: FastifyReply, answered: Answered): AuthorityRequirement {
    reply.status(answered.status).headers(answered.headers);
    return answered.body;
  }

  /** For the routes no decorator guards: a caller who cannot read the register is refused. */
  private callerOfRegister(request: FastifyRequest, projectId: string) {
    const identified = this.callerOf(request, projectId);
    if (!may(identified.caller, 'noc:view')) throw forbidden();
    return identified;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined || scope === undefined) throw forbidden();
    const caller: Caller = { principal, projectId };
    return { caller, scope };
  }
}
