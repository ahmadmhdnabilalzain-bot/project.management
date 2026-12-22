import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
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
  END_PERSON_PATH,
  type EndPersonRequest,
  endPersonRequestSchema,
  endPersonRoute,
  type ListTradesQuery,
  listTradesQuerySchema,
  listTradesRoute,
  type TradeListResponse,
  TRADES_PATH,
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
import { servedPath } from '../../platform/http/api-prefix.js';
import { nextLink } from '../../platform/http/next-link.js';

const projectPipe = new ZodValidationPipe(projectIdParamSchema);

const personPipe = new ZodValidationPipe(projectPersonIdParamSchema);

const inProject = (template: string, projectId: string): string =>
  template.replace('{projectId}', projectId);

interface RosterCommand {
  readonly principal: RequestPrincipal;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly status: 200 | 201;
  /** Logged once the command has committed. */
  readonly done: string;
}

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
      reply.header('link', nextLink(inProject(PEOPLE_PATH, projectId), Object.fromEntries(next)));
    }
    return { data: [...page.items], page: { limit: query.limit, nextCursor: page.nextCursor } };
  }

  @Route(listTradesRoute)
  @RequirePermission('worker:view', rosterResource)
  async listTrades(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listTradesQuerySchema)) query: ListTradesQuery,
  ): Promise<TradeListResponse> {
    const page = await this.service.listTrades(principal, projectId, query);
    if (page.nextCursor !== null) {
      const next = { limit: query.limit, cursor: page.nextCursor };
      reply.header('link', nextLink(inProject(TRADES_PATH, projectId), next));
    }
    return { data: page.items, page: { limit: query.limit, nextCursor: page.nextCursor } };
  }

  @Route(addPersonRoute)
  @RequirePermission('worker:create', rosterResource)
  add(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(addPersonRequestSchema)) body: AddPersonRequest,
  ): Promise<RosterEntry> {
    const command: RosterCommand = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: PEOPLE_PATH,
      pathParams: {},
      status: 201,
      done: 'Person added to the roster',
    };
    return this.once(command, (tx) => this.service.addIn(tx, principal, projectId, body));
  }

  @Route(endPersonRoute)
  @RequirePermission('worker:offboard', rosterResource)
  end(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('projectPersonId', personPipe) projectPersonId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(endPersonRequestSchema)) body: EndPersonRequest,
  ): Promise<RosterEntry> {
    const command: RosterCommand = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: END_PERSON_PATH,
      pathParams: { projectPersonId },
      status: 200,
      done: 'Roster assignment ended',
    };
    return this.once(command, (tx) =>
      this.service.endIn(tx, principal, projectId, projectPersonId, parseIfMatch(ifMatch), body),
    );
  }

  /**
   * Runs a roster command at most once per `Idempotency-Key`, in the holder's own scope. The
   * response holds ids only, so the idempotency store never holds a name.
   */
  private async once(
    command: RosterCommand,
    work: (tx: TenantTransaction) => Promise<RosterEntry>,
  ): Promise<RosterEntry> {
    const { principal, request, reply, projectId } = command;
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        // The service adds the acting organisation: the same key for another company differs.
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.routeTemplate,
          pathParams: { ...command.pathParams, projectId },
          body: request.body,
        }),
        projectId,
        scope: rosterScope(principal, projectId),
      },
      async (tx) => {
        const entry = await work(tx);
        return {
          status: command.status,
          headers: {
            ...(command.status === 201
              ? { location: `${servedPath(inProject(PEOPLE_PATH, projectId))}/${entry.id}` }
              : {}),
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
        command.done,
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
    @Param('projectPersonId', personPipe) projectPersonId: string,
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
