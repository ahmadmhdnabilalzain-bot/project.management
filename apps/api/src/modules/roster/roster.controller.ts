import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import {
  type AddPersonRequest,
  addPersonRequestSchema,
  addPersonRoute,
  type ChangePersonRequest,
  changePersonRequestSchema,
  changePersonRoute,
  type ListPeopleQuery,
  listPeopleQuerySchema,
  listPeopleRoute,
  PEOPLE_PATH,
  type PeopleListResponse,
  projectIdParamSchema,
  projectPersonIdParamSchema,
  type RosterEntry,
} from './roster.contract.js';
import { rosterResource } from './roster.resource.js';
import { RosterService, rosterScope } from './roster.service.js';

const projectPipe = new ZodValidationPipe(projectIdParamSchema);

const pathOf = (projectId: string): string =>
  `/api${PEOPLE_PATH.replace('{projectId}', projectId)}`;

/** HTTP transport of the roster: parse, call the service, shape the answer. */
@Controller()
export class RosterController {
  constructor(
    @Inject(RosterService) private readonly service: RosterService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @InjectPinoLogger(RosterController.name) private readonly logger: PinoLogger,
  ) {}

  @Route(listPeopleRoute)
  @RequirePermission('worker:view', rosterResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listPeopleQuerySchema)) query: ListPeopleQuery,
  ): Promise<PeopleListResponse> {
    const page = await this.service.list(principal, projectId, query);
    if (page.nextCursor !== null) {
      const next = new URLSearchParams({ limit: String(query.limit), cursor: page.nextCursor });
      for (const name of ['status', 'employerOrganisationId'] as const) {
        const value = query[name];
        if (value !== undefined) next.set(name, value);
      }
      reply.header('link', `<${pathOf(projectId)}?${next.toString()}>; rel="next"`);
    }
    return { data: [...page.items], page: { limit: query.limit, nextCursor: page.nextCursor } };
  }

  @Route(addPersonRoute)
  @RequirePermission('worker:create', rosterResource)
  async add(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(addPersonRequestSchema)) body: AddPersonRequest,
  ): Promise<RosterEntry> {
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        // The acting organisation is part of the request: the same key for another company differs.
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: PEOPLE_PATH,
          pathParams: { projectId, organisationId: principal.orgId },
          body: request.body,
        }),
        requestScope: rosterScope(principal, projectId),
      },
      async (tx) => {
        const entry = await this.service.addIn(tx, principal, projectId, body);
        return {
          status: 201,
          headers: {
            location: `${pathOf(projectId)}/${entry.id}`,
            etag: formatRowVersionEtag(entry.rowVersion),
            'content-type': 'application/json',
          },
          body: entry,
        };
      },
    );
    const entry = result.response.body as RosterEntry;
    if (result.replayed) {
      reply.header('idempotent-replayed', 'true');
    } else {
      this.logger.info(
        { projectId, projectPersonId: entry.id, actorUserId: principal.userId },
        'Person added to the roster',
      );
    }
    reply.status(result.response.status).headers(result.response.headers);
    return entry;
  }

  @Route(changePersonRoute)
  @RequirePermission('worker:edit', rosterResource)
  async change(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('projectPersonId', new ZodValidationPipe(projectPersonIdParamSchema))
    projectPersonId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(changePersonRequestSchema)) body: ChangePersonRequest,
  ): Promise<RosterEntry> {
    const entry = await this.service.change(
      principal,
      projectId,
      projectPersonId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(entry.rowVersion));
    return entry;
  }
}
