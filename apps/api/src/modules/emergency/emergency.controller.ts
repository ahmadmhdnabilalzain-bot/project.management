import { Body, Controller, Header, Headers, HttpCode, Inject, Param, Req } from '@nestjs/common';
import {
  confirmEmergencyPlanRoute,
  createEmergencyEntryRoute,
  createEmergencyEntrySchema,
  createEmergencyExternalRoute,
  type CreateEmergencyEntry,
  type EmergencyEntryBody,
  emergencyEntryBodySchema,
  type EmergencyExternalBody,
  emergencyExternalBodySchema,
  type EmergencyPlanView,
  getEmergencyPlanRoute,
  getEmergencyPosterRoute,
  idParamSchema,
  reorderEmergencyEntriesRoute,
  reorderEmergencyEntriesSchema,
  type ReorderEmergencyEntries,
  retireEmergencyEntryRoute,
  retireEmergencyExternalRoute,
  type RetireEmergency,
  retireEmergencySchema,
  type RouteContract,
  setUpEmergencyPlanRoute,
  updateEmergencyEntryRoute,
  updateEmergencyExternalRoute,
  type UpdateEmergencyPlan,
  updateEmergencyPlanRoute,
  updateEmergencyPlanSchema,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { EmergencyViewer } from './emergency.access.js';
import { emergencyForbidden } from './emergency.errors.js';
import { EDIT, emergencyResource, VIEW } from './emergency.resource.js';
import { EmergencyExternalService } from './emergency-external.service.js';
import { EmergencyPosterService } from './emergency-poster.service.js';
import { EmergencyService } from './emergency.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

type Work = (tx: TenantTransaction, viewer: EmergencyViewer) => Promise<EmergencyPlanView>;

/** HTTP transport of the tree: identify the caller, open the scope, call the service. */
@Controller()
export class EmergencyController {
  constructor(
    @Inject(EmergencyService) private readonly service: EmergencyService,
    @Inject(EmergencyExternalService) private readonly externals: EmergencyExternalService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(EmergencyPosterService) private readonly posters: EmergencyPosterService,
  ) {}

  @Route(getEmergencyPlanRoute)
  @RequirePermission(VIEW, emergencyResource)
  view(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<EmergencyPlanView> {
    return this.scoped(request, projectId, (tx, viewer) => this.service.view(tx, viewer));
  }

  @Route(getEmergencyPosterRoute)
  @Header('cache-control', 'no-store')
  @RequirePermission(VIEW, emergencyResource)
  poster(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<EmergencyPlanView> {
    return this.scoped(request, projectId, (tx, viewer) => this.posters.print(tx, viewer));
  }

  @Route(setUpEmergencyPlanRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  setUp(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<EmergencyPlanView> {
    return this.once(request, projectId, setUpEmergencyPlanRoute, {}, (tx, viewer) =>
      this.service.setUp(tx, viewer),
    );
  }

  @Route(updateEmergencyPlanRoute)
  @RequirePermission(EDIT, emergencyResource)
  updatePlan(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateEmergencyPlanSchema)) body: UpdateEmergencyPlan,
  ): Promise<EmergencyPlanView> {
    const version = parseIfMatch(ifMatch);
    return this.scoped(request, projectId, (tx, viewer) =>
      this.service.updatePlan(tx, viewer, version, body),
    );
  }

  @Route(confirmEmergencyPlanRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  confirm(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<EmergencyPlanView> {
    return this.once(request, projectId, confirmEmergencyPlanRoute, {}, (tx, viewer) =>
      this.service.confirm(tx, viewer),
    );
  }

  @Route(createEmergencyEntryRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  createEntry(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createEmergencyEntrySchema)) body: CreateEmergencyEntry,
  ): Promise<EmergencyPlanView> {
    return this.once(request, projectId, createEmergencyEntryRoute, { body }, (tx, viewer) =>
      this.service.createEntry(tx, viewer, body),
    );
  }

  @Route(reorderEmergencyEntriesRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  reorder(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(reorderEmergencyEntriesSchema)) body: ReorderEmergencyEntries,
  ): Promise<EmergencyPlanView> {
    return this.once(request, projectId, reorderEmergencyEntriesRoute, { body }, (tx, viewer) =>
      this.service.reorder(tx, viewer, body),
    );
  }

  @Route(updateEmergencyEntryRoute)
  @RequirePermission(EDIT, emergencyResource)
  updateEntry(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('entryId', idPipe) entryId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(emergencyEntryBodySchema)) body: EmergencyEntryBody,
  ): Promise<EmergencyPlanView> {
    const version = parseIfMatch(ifMatch);
    return this.scoped(request, projectId, (tx, viewer) =>
      this.service.updateEntry(tx, viewer, entryId, version, body),
    );
  }

  @Route(retireEmergencyEntryRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  retireEntry(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('entryId', idPipe) entryId: string,
    @Body(new ZodValidationPipe(retireEmergencySchema)) body: RetireEmergency,
  ): Promise<EmergencyPlanView> {
    const params = { entryId };
    return this.once(
      request,
      projectId,
      retireEmergencyEntryRoute,
      { params, body },
      (tx, viewer) => this.service.retireEntry(tx, viewer, entryId, body.reason),
    );
  }

  @Route(createEmergencyExternalRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  createExternal(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(emergencyExternalBodySchema)) body: EmergencyExternalBody,
  ): Promise<EmergencyPlanView> {
    return this.once(request, projectId, createEmergencyExternalRoute, { body }, (tx, viewer) =>
      this.externals.createExternal(tx, viewer, body),
    );
  }

  @Route(updateEmergencyExternalRoute)
  @RequirePermission(EDIT, emergencyResource)
  updateExternal(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('contactId', idPipe) contactId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(emergencyExternalBodySchema)) body: EmergencyExternalBody,
  ): Promise<EmergencyPlanView> {
    const version = parseIfMatch(ifMatch);
    return this.scoped(request, projectId, (tx, viewer) =>
      this.externals.updateExternal(tx, viewer, contactId, version, body),
    );
  }

  @Route(retireEmergencyExternalRoute)
  @HttpCode(200)
  @RequirePermission(EDIT, emergencyResource)
  retireExternal(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('contactId', idPipe) contactId: string,
    @Body(new ZodValidationPipe(retireEmergencySchema)) body: RetireEmergency,
  ): Promise<EmergencyPlanView> {
    const params = { contactId };
    const route = retireEmergencyExternalRoute;
    return this.once(request, projectId, route, { params, body }, (tx, viewer) =>
      this.externals.retireExternal(tx, viewer, contactId, body.reason),
    );
  }

  private caller(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined) throw emergencyForbidden();
    const scope = { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId };
    return { scope, viewer: { principal, projectId } };
  }

  private scoped(request: FastifyRequest, projectId: string, work: Work) {
    const { scope, viewer } = this.caller(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, viewer));
  }

  /**
   * A `POST` carries a key, so a repeat writes nothing. The tree names people and their numbers, so
   * no answer is stored: a repeat is answered with the tree as it stands then.
   */
  private async once(
    request: FastifyRequest,
    projectId: string,
    route: Pick<RouteContract, 'path'>,
    sent: { readonly params?: Record<string, string>; readonly body?: unknown },
    work: Work,
  ): Promise<EmergencyPlanView> {
    const { scope, viewer } = this.caller(request, projectId);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    let answer: EmergencyPlanView | undefined;
    await this.idempotency.execute(
      {
        tenantId: viewer.principal.tenantId,
        userId: viewer.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.path,
          pathParams: { projectId, ...sent.params },
          body: sent.body ?? {},
        }),
      },
      async (tx) => {
        answer = await work(tx, viewer);
        return { status: 200, headers: {}, body: null };
      },
      (tx) => this.service.assertEditor(tx, viewer),
    );
    return answer ?? this.scoped(request, projectId, (tx) => this.service.view(tx, viewer));
  }
}
