import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { nextLink } from '../../platform/http/next-link.js';
import { getRawBody } from '../../platform/http/raw-body.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { PROBLEM_CODES } from '@pm/contracts';
import { projectResource } from '../attendance-devices/attendance-device.resource.js';
import {
  type AttendanceImport,
  type AttendanceImportList,
  columnMappingSchema,
  cosignImportRoute,
  getColumnMappingRoute,
  getWorkerMapRoute,
  IMPORT_COSIGN_PATH,
  type ImportListQuery,
  importListQuerySchema,
  IMPORT_REJECT_PATH,
  IMPORTS_PATH,
  listImportsRoute,
  putColumnMappingRoute,
  putWorkerMapRoute,
  rejectImportRoute,
  type StoredColumnMapping,
  uploadImportQuerySchema,
  type UploadImportQuery,
  uploadImportRoute,
  type WorkerMap,
  workerMapSchema,
} from './import.contract.js';
import { IMPORT_CURSOR } from './import.cursor.js';
import { attendanceImportResource } from './import.resource.js';
import { DeviceMappings } from './device-mappings.js';
import { importScope } from './import.scope.js';
import { AttendanceImportService } from './import.service.js';

const uuidPipe = new ZodValidationPipe(z.uuid());

interface Command {
  readonly principal: RequestPrincipal;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  /** What makes two requests with one key the same one. */
  readonly body: unknown;
  readonly status: 200 | 201;
  readonly done: string;
}

/** HTTP transport of attendance imports and of what a device needs for them. */
@Controller()
export class AttendanceImportController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttendanceImportService) private readonly imports: AttendanceImportService,
    @Inject(DeviceMappings) private readonly mappings: DeviceMappings,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @InjectPinoLogger(AttendanceImportController.name) private readonly logger: PinoLogger,
  ) {}

  @Route(getColumnMappingRoute)
  @RequirePermission('attendance_device:view', projectResource)
  getMapping(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('deviceId', uuidPipe) deviceId: string,
  ): Promise<StoredColumnMapping> {
    return this.database.withScope(importScope(principal, projectId), (tx) =>
      this.mappings.columnMapping(tx, principal, projectId, deviceId),
    );
  }

  @Route(putColumnMappingRoute)
  @RequirePermission('attendance_device:manage', projectResource)
  putMapping(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('deviceId', uuidPipe) deviceId: string,
    @Body(new ZodValidationPipe(columnMappingSchema)) body: StoredColumnMapping['mapping'],
  ): Promise<StoredColumnMapping> {
    return this.database.withScope(importScope(principal, projectId), (tx) =>
      this.mappings.putColumnMapping(tx, principal, projectId, deviceId, body),
    );
  }

  @Route(getWorkerMapRoute)
  @RequirePermission('attendance_device:view', projectResource)
  getMap(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('deviceId', uuidPipe) deviceId: string,
  ): Promise<WorkerMap> {
    return this.database.withScope(importScope(principal, projectId), (tx) =>
      this.mappings.workerMap(tx, principal, projectId, deviceId),
    );
  }

  @Route(putWorkerMapRoute)
  @RequirePermission('attendance_device:manage', projectResource)
  putMap(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('deviceId', uuidPipe) deviceId: string,
    @Body(new ZodValidationPipe(workerMapSchema)) body: WorkerMap,
  ): Promise<WorkerMap> {
    return this.database.withScope(importScope(principal, projectId), (tx) =>
      this.mappings.putWorkerMap(tx, principal, projectId, deviceId, body),
    );
  }

  @Route(listImportsRoute)
  @RequirePermission('attendance_review:view', projectResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuidPipe) projectId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new ZodValidationPipe(importListQuerySchema)) { limit, cursor }: ImportListQuery,
  ): Promise<AttendanceImportList> {
    // A cursor is of the person it was given to, in one company and one project.
    const scope = {
      tenantId: principal.tenantId,
      filters: { projectId, orgId: principal.orgId, userId: principal.userId },
    };
    const after =
      cursor === undefined ? undefined : this.cursors.decode(IMPORT_CURSOR, scope, cursor);
    const page = await this.database.withScope(importScope(principal, projectId), (tx) =>
      this.imports.list(tx, principal, projectId, {
        limit,
        ...(after === undefined ? {} : { after }),
      }),
    );
    const nextCursor =
      page.next === null ? null : this.cursors.encode(IMPORT_CURSOR, scope, page.next);
    if (nextCursor !== null) {
      reply.header(
        'link',
        nextLink(IMPORTS_PATH.replace('{projectId}', projectId), {
          limit: String(limit),
          cursor: nextCursor,
        }),
      );
    }
    return { data: page.data, page: { limit, nextCursor } };
  }

  @Route(uploadImportRoute)
  @RequirePermission('attendance_event:create', projectResource)
  async upload(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Query(new ZodValidationPipe(uploadImportQuerySchema)) query: UploadImportQuery,
  ): Promise<AttendanceImport> {
    const bytes = getRawBody(request);
    if (bytes === null || bytes.length === 0) {
      throw new DomainError(PROBLEM_CODES.unsupportedMediaType, 415, 'Send the file as text/csv.');
    }
    const file = await this.imports.screenFile({ tenantId: principal.tenantId, projectId }, bytes);
    const command: Command = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: IMPORTS_PATH,
      pathParams: {},
      body: { ...query, fileSha256: file.hash },
      status: 201,
      done: 'Attendance file imported',
    };
    return this.once(command, (tx) => this.imports.upload(tx, principal, projectId, query, file));
  }

  @Route(cosignImportRoute)
  @RequirePermission('attendance_event:approve', attendanceImportResource)
  cosign(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('importId', uuidPipe) importId: string,
  ): Promise<AttendanceImport> {
    const command: Command = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: IMPORT_COSIGN_PATH,
      pathParams: { importId },
      body: null,
      status: 200,
      done: 'Attendance import approved',
    };
    return this.once(command, (tx) =>
      this.imports.decide(tx, principal, projectId, importId, 'approved'),
    );
  }

  @Route(rejectImportRoute)
  @RequirePermission('attendance_event:approve', attendanceImportResource)
  reject(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuidPipe) projectId: string,
    @Param('importId', uuidPipe) importId: string,
  ): Promise<AttendanceImport> {
    const command: Command = {
      principal,
      request,
      reply,
      projectId,
      routeTemplate: IMPORT_REJECT_PATH,
      pathParams: { importId },
      body: null,
      status: 200,
      done: 'Attendance import refused',
    };
    return this.once(command, (tx) =>
      this.imports.decide(tx, principal, projectId, importId, 'rejected'),
    );
  }

  /** Runs a command at most once per `Idempotency-Key`, in the device owner's scope. */
  private async once(
    command: Command,
    work: (tx: TenantTransaction) => Promise<AttendanceImport>,
  ): Promise<AttendanceImport> {
    const { principal, request, reply, projectId } = command;
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.routeTemplate,
          pathParams: { ...command.pathParams, projectId },
          body: command.body,
        }),
        projectId,
        scope: importScope(principal, projectId),
      },
      async (tx) => ({
        status: command.status,
        headers: { 'content-type': 'application/json' },
        body: await work(tx),
      }),
    );
    const stored = result.response.body as AttendanceImport;
    if (result.replayed) reply.header('idempotent-replayed', 'true');
    else this.logger.info({ importId: stored.id, status: stored.status }, command.done);
    reply.status(result.response.status);
    return stored;
  }
}
