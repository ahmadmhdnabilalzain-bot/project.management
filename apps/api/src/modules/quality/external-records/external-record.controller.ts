import {
  createExternalRecordRequestSchema,
  createExternalRecordRoute,
  type CreateExternalRecordRequest,
  type ExternalRecord,
  type ExternalRecordList,
  getExternalRecordRoute,
  listExternalRecordsQuerySchema,
  listExternalRecordsRoute,
  type ListExternalRecordsQuery,
  putExternalRecordRequestSchema,
  putExternalRecordRoute,
  type PutExternalRecordRequest,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { inspectionRoute } from '../inspections/inspection.resource.js';
import { externalRecordForbidden } from './external-record.errors.js';
import { type ExternalRecordCaller, ExternalRecordService } from './external-record.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('external-inspection-records', 'createdAt desc,id desc');

/**
 * Every route asks `wir:view`, which each recorder holds; who may write is narrower and differs by
 * kind, so the service decides it (`external-record.access.ts`).
 */
@Controller()
export class ExternalRecordController {
  constructor(
    @Inject(ExternalRecordService) private readonly service: ExternalRecordService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listExternalRecordsRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listExternalRecordsQuerySchema)) query: ListExternalRecordsQuery,
  ): Promise<ExternalRecordList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getExternalRecordRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) recordId: string,
  ): Promise<ExternalRecord> {
    const { caller, scope } = this.callerOf(request, projectId);
    const record = await this.database.withScope(scope, (tx) =>
      this.service.get(tx, caller, recordId),
    );
    return this.tagged(reply, record);
  }

  @Route(createExternalRecordRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createExternalRecordRequestSchema))
    body: CreateExternalRecordRequest,
  ): Promise<ExternalRecord> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const key = parseIdempotencyKey(Array.isArray(header) ? header[0] : header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createExternalRecordRoute.path,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const id = await this.service.create(tx, caller, body);
        const record = await this.service.get(tx, caller, id);
        return {
          status: 201,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(record.rowVersion),
          },
          body: record,
        };
      },
      // Asked before a stored answer is replayed, so that a key outlives no right.
      (tx) => this.service.assertMayRecord(tx, caller, body.recordKind),
    );
    reply.status(response.status);
    void reply.headers(response.headers);
    if (replayed) void reply.header('idempotent-replayed', 'true');
    return response.body as ExternalRecord;
  }

  @Route(putExternalRecordRoute)
  @RequirePermission('wir:view', inspectionRoute('wir:view'))
  async replace(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) recordId: string,
    @Body(new ZodValidationPipe(putExternalRecordRequestSchema)) body: PutExternalRecordRequest,
  ): Promise<ExternalRecord> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const record = await this.database.withScope(scope, async (tx) => {
      await this.service.replace(tx, caller, { id: recordId, expectedRowVersion }, body);
      return this.service.get(tx, caller, recordId);
    });
    return this.tagged(reply, record);
  }

  private tagged(reply: FastifyReply, record: ExternalRecord): ExternalRecord {
    reply.header('etag', formatRowVersionEtag(record.rowVersion));
    return record;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw externalRecordForbidden();
    const caller: ExternalRecordCaller = { principal, projectId };
    return { caller, scope };
  }
}
