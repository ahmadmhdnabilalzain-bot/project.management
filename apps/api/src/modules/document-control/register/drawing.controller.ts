import { decide, type ResourceContext } from '@pm/policy';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import {
  confirmDrawingConversionRoute,
  confirmDrawingConversionSchema,
  getDrawingConversionRoute,
  getDrawingOptionsRoute,
  getDrawingRevisionFileRoute,
  getDrawingRoute,
  listDrawingsQuerySchema,
  listDrawingsRoute,
  printDrawingRevisionRoute,
  type ListDrawingsQuery,
  drawingFileQuerySchema,
  type DrawingFileQuery,
} from '@pm/contracts';
import { PROBLEM_CODES, type RouteContract } from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
  TakesACopy,
} from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { RevisionAction } from './drawing-rules.js';
import { APP_CONFIG, type AppConfig } from '../../../config/index.js';
import {
  createDrawingRequestSchema,
  type CreateDrawingRequest,
  createDrawingRoute,
  createRevisionRequestSchema,
  type CreateRevisionRequest,
  createRevisionRoute,
  emptyRequestSchema,
  idParamSchema,
  issueRequestSchema,
  type IssueRequest,
  issueForConstructionRoute,
  issueRevisionRoute,
  projectIdParamSchema,
  publishRevisionRoute,
  shareRequestSchema,
  shareRevisionRoute,
  withdrawRequestSchema,
  withdrawRevisionRoute,
  withdrawToWipRoute,
} from './drawing.contract.js';
import { DrawingPrintService } from './drawing-print.service.js';
import { type DrawingCaller, DrawingService, type MoveBody } from './drawing.service.js';
import {
  drawingOptionsResource,
  drawingResource,
  newDrawingResource,
  registerResource,
} from './drawing.resource.js';

const MOVE_ROUTES: Record<RevisionAction, RouteContract> = {
  share: shareRevisionRoute,
  'withdraw-to-wip': withdrawToWipRoute,
  publish: publishRevisionRoute,
  withdraw: withdrawRevisionRoute,
};

interface MoveHeaders {
  readonly ifMatch: string | undefined;
  readonly key: string | undefined;
}

const projectPipe = new ZodValidationPipe(projectIdParamSchema);
const idPipe = new ZodValidationPipe(idParamSchema);

function callerOf(request: PrincipalRequest, projectId: string): DrawingCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, projectId, userId, orgId };
}

/** HTTP transport of the drawing register: identify the caller, parse, call, shape. */
@Controller()
export class DrawingController {
  constructor(
    @Inject(DrawingService) private readonly service: DrawingService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(DrawingPrintService) private readonly printing: DrawingPrintService,
    @Inject(APP_CONFIG) private readonly config: Pick<AppConfig, 'attachments'>,
    @InjectPinoLogger('DrawingController') private readonly logger: PinoLogger,
  ) {}

  @Route(getDrawingOptionsRoute)
  @RequirePermission('drawing:create', drawingOptionsResource)
  async options(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
  ) {
    const { drawingConversion } = this.config.attachments;
    return this.service.options(callerOf(request, projectId), drawingConversion);
  }

  @Route(createDrawingRoute)
  @RequirePermission('drawing:create', newDrawingResource)
  async create(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(createDrawingRequestSchema)) body: CreateDrawingRequest,
  ) {
    const caller = callerOf(request, projectId);
    return this.once(
      { route: createDrawingRoute, status: 201 },
      caller,
      reply,
      key,
      { projectId },
      body,
      (tx) => this.service.create(caller, body, tx),
    );
  }

  @Route(listDrawingsRoute)
  @RequirePermission('drawing:view', registerResource)
  async list(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listDrawingsQuerySchema)) query: ListDrawingsQuery,
  ) {
    return this.service.list(callerOf(request, projectId), {
      disciplineCodes: query['filter[disciplineCode]'],
      drawingTypes: query['filter[drawingType]'],
      containers: query['filter[container]'],
      q: query.q,
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  @Route(getDrawingRoute)
  @RequirePermission('drawing:view', registerResource)
  async get(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
  ) {
    return this.service.get(callerOf(request, projectId), drawingId);
  }

  @Route(getDrawingRevisionFileRoute)
  @TakesACopy()
  @RequirePermission('drawing:view', registerResource)
  async file(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Query(new ZodValidationPipe(drawingFileQuerySchema)) query: DrawingFileQuery,
  ) {
    const caller = callerOf(request, projectId);
    const maySave = this.mayTakeACopy(request, { drawingId, revisionId });
    const { disposition } = query;
    const link = await this.service.file(caller, drawingId, revisionId, disposition, maySave);
    // The link holds the storage key and a signature: only who asked is logged, never the link.
    this.logger.info({ drawingId, revisionId, disposition }, 'Drawing file link issued');
    return link;
  }

  @Route(printDrawingRevisionRoute)
  @TakesACopy()
  @RequirePermission('drawing:view', registerResource)
  async print(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ) {
    const mayPrint = this.mayTakeACopy(request, { drawingId, revisionId });
    const caller = callerOf(request, projectId);
    const copy = await this.printing.print(caller, drawingId, revisionId, mayPrint);
    this.logger.info({ drawingId, revisionId, stripPages: copy.stripPages }, 'Drawing printed');
    void reply.header('cache-control', 'no-store');
    void reply.header('x-pm-print-strip-pages', String(copy.stripPages));
    void reply.header('x-pm-print-sheet-mm', copy.sheetMm);
    return new StreamableFile(copy.pdf, {
      type: 'application/pdf',
      disposition: `inline; filename="${copy.filename}"`,
      length: copy.pdf.length,
    });
  }

  private mayTakeACopy(request: PrincipalRequest, ids: Record<string, string>) {
    return (resource: ResourceContext): boolean => {
      const principal = getRequestPrincipal(request);
      const allowed =
        principal !== undefined &&
        decide({ principal, permission: 'drawing:download', resource }).effect === 'allow';
      if (!allowed) this.logger.warn(ids, 'A copy of a drawing file refused');
      return allowed;
    };
  }

  @Route(getDrawingConversionRoute)
  @RequirePermission('drawing:view', registerResource)
  async conversion(
    @Req() request: PrincipalRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ) {
    return this.service.conversion(callerOf(request, projectId), drawingId, revisionId);
  }

  @Route(confirmDrawingConversionRoute)
  @RequirePermission('drawing:create', drawingResource)
  @HttpCode(200)
  async confirmConversion(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(confirmDrawingConversionSchema)) body: { fileId: string },
  ) {
    const caller = callerOf(request, projectId);
    return this.once(
      { route: confirmDrawingConversionRoute, status: 200 },
      caller,
      reply,
      key,
      { projectId, drawingId, revisionId },
      body,
      (tx) => this.service.confirmConversion(caller, drawingId, revisionId, body.fileId, tx),
    );
  }

  @Route(createRevisionRoute)
  @RequirePermission('drawing:create', drawingResource)
  async createRevision(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(createRevisionRequestSchema)) body: CreateRevisionRequest,
  ) {
    const caller = callerOf(request, projectId);
    return this.once(
      { route: createRevisionRoute, status: 201 },
      caller,
      reply,
      key,
      { projectId, drawingId },
      body,
      (tx) => this.service.createRevision(caller, drawingId, body, tx),
    );
  }

  @Route(issueForConstructionRoute)
  @RequirePermission('drawing:publish', drawingResource)
  @HttpCode(200)
  async issueForConstruction(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(emptyRequestSchema)) _body: unknown,
  ) {
    const expected = parseIfMatch(ifMatch);
    const caller = callerOf(request, projectId);
    const drawing = await this.once(
      { route: issueForConstructionRoute, status: 200 },
      caller,
      reply,
      key,
      // The version read is part of the request, as for a move.
      { projectId, drawingId, ifMatch: String(expected) },
      {},
      (tx) => this.service.issueForConstruction(caller, drawingId, expected, tx),
    );
    reply.header('etag', `"${String(drawing.rowVersion)}"`);
    return drawing;
  }

  @Route(shareRevisionRoute)
  @RequirePermission('drawing:submit', drawingResource)
  @HttpCode(200)
  async share(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(shareRequestSchema)) body: MoveBody,
  ) {
    return this.move(
      'share',
      request,
      reply,
      [projectId, drawingId, revisionId],
      { ifMatch, key },
      body,
    );
  }

  @Route(withdrawToWipRoute)
  @RequirePermission('drawing:submit', drawingResource)
  @HttpCode(200)
  async withdrawToWip(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(emptyRequestSchema)) _body: unknown,
  ) {
    return this.move(
      'withdraw-to-wip',
      request,
      reply,
      [projectId, drawingId, revisionId],
      { ifMatch, key },
      {},
    );
  }

  @Route(publishRevisionRoute)
  @RequirePermission('drawing:publish', drawingResource)
  @HttpCode(200)
  async publish(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(emptyRequestSchema)) _body: unknown,
  ) {
    return this.move(
      'publish',
      request,
      reply,
      [projectId, drawingId, revisionId],
      { ifMatch, key },
      {},
    );
  }

  @Route(withdrawRevisionRoute)
  @RequirePermission('drawing:publish', drawingResource)
  @HttpCode(200)
  async withdraw(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(withdrawRequestSchema)) body: MoveBody,
  ) {
    return this.move(
      'withdraw',
      request,
      reply,
      [projectId, drawingId, revisionId],
      { ifMatch, key },
      body,
    );
  }

  @Route(issueRevisionRoute)
  @RequirePermission('drawing:publish', drawingResource)
  @HttpCode(200)
  async issue(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(issueRequestSchema)) body: IssueRequest,
  ) {
    const caller = callerOf(request, projectId);
    return this.once(
      { route: issueRevisionRoute, status: 200 },
      caller,
      reply,
      key,
      { projectId, drawingId, revisionId },
      body,
      (tx) => this.service.issue(caller, drawingId, revisionId, body.recipientOrgIds, tx),
    );
  }

  private async move(
    action: RevisionAction,
    request: PrincipalRequest,
    reply: FastifyReply,
    [projectId, drawingId, revisionId]: readonly [string, string, string],
    headers: MoveHeaders,
    body: MoveBody,
  ) {
    const expected = parseIfMatch(headers.ifMatch);
    const caller = callerOf(request, projectId);
    const revision = await this.once(
      { route: MOVE_ROUTES[action], status: 200 },
      caller,
      reply,
      headers.key,
      // The version read is part of the request: the same key with another one is another request.
      { projectId, drawingId, revisionId, ifMatch: String(expected) },
      body,
      (tx) => this.service.move(caller, drawingId, revisionId, action, expected, body, tx),
    );
    reply.header('etag', `"${String(revision.rowVersion)}"`);
    return revision;
  }

  /** Creates and commands run at most once per `Idempotency-Key` (conventions section 4). */
  private async once<T>(
    { route, status }: { readonly route: RouteContract; readonly status: 200 | 201 },
    caller: DrawingCaller,
    reply: FastifyReply,
    header: string | undefined,
    pathParams: Record<string, string>,
    body: unknown,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const key = parseIdempotencyKey(header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        // Binds the company for the protected writes, and ties the key to it.
        scope: { tenantId: caller.tenantId, projectId: caller.projectId, partyOrgId: caller.orgId },
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.path,
          pathParams,
          body,
        }),
      },
      async (tx) => ({
        status,
        headers: { 'content-type': 'application/json' },
        body: await work(tx),
      }),
    );
    if (result.replayed) void reply.header('idempotent-replayed', 'true');
    return result.response.body as T;
  }
}
