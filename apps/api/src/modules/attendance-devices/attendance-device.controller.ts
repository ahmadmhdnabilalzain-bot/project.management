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
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  RequirePermission,
  type RequestPrincipal,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PROBLEM_CODES } from '@pm/contracts';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import {
  type AttendanceDeviceResponse,
  approveDeviceRoute,
  type DeviceListResponse,
  enrolDeviceRequestSchema,
  type EnrolDeviceRequest,
  type EnrolDeviceResponse,
  enrolDeviceRoute,
  getDeviceRoute,
  listDevicesQuerySchema,
  listDevicesRoute,
  type ListDevicesQuery,
  GATE_LOCATIONS_PATH,
  gateLocationsRoute,
  listLocationsQuerySchema,
  type ListLocationsQuery,
  type LocationPage,
  reasonRequestSchema,
  type ReasonRequest,
  resumeDeviceRoute,
  revokeDeviceRoute,
  suspendDeviceRoute,
} from '@pm/contracts';
import { nextLink } from '../../platform/http/next-link.js';
import { LocationList } from '../project-structure/location-list.js';
import { toDeviceResponse } from './attendance-device.mapper.js';
import type { AttendanceDevice, DeviceCaller } from './attendance-device.model.js';
import { deviceResource, deviceViewPolicy, projectResource } from './attendance-device.resource.js';
import { AttendanceDeviceService } from './attendance-device.service.js';
import { parseIfMatch } from './device-rules.js';

const projectPipe = new ZodValidationPipe(z.uuid());
const devicePipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('attendance.devices', 'createdAt desc,id desc');

function principalOf(request: FastifyRequest): RequestPrincipal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

function callerOf(request: FastifyRequest): DeviceCaller {
  const { tenantId, userId, orgId } = principalOf(request);
  return { tenantId, userId, orgId };
}

const etag = (rowVersion: number): string => `"${String(rowVersion)}"`;

/** HTTP transport for the device registry: identify the caller, parse input, call the service, shape output. */
@Controller()
export class AttendanceDeviceController {
  constructor(
    @Inject(AttendanceDeviceService) private readonly service: AttendanceDeviceService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(LocationList) private readonly locations: LocationList,
  ) {}

  /**
   * Named exception to R6 (leader ruling on #132): enrolment is idempotent by the client-chosen
   * `clientId`, not by the platform idempotency store. That store replays the stored response, and
   * this response holds the one-time device secret, which must never be persisted in clear. A
   * repeat with the same `clientId` and body returns the same device with `credential: null`.
   */
  @Route(enrolDeviceRoute)
  @RequirePermission('attendance_device:manage', projectResource)
  async enrol(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(enrolDeviceRequestSchema)) body: EnrolDeviceRequest,
  ): Promise<EnrolDeviceResponse> {
    const result = await this.service.enrol(callerOf(request), projectId, body);
    reply.status(result.created ? 201 : 200).header('etag', etag(result.device.rowVersion));
    return { device: toDeviceResponse(result.device), credential: result.credential };
  }

  @Route(listDevicesRoute)
  @RequirePermission('attendance_device:view', projectResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listDevicesQuerySchema)) query: ListDevicesQuery,
  ): Promise<DeviceListResponse> {
    const caller = callerOf(request);
    const scope = listScope(caller.tenantId, { projectId, status: query.status });
    const { cursor } = query;
    const page = await this.service.list(
      caller,
      projectId,
      {
        limit: query.limit,
        status: query.status,
        after: cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor),
      },
      deviceViewPolicy(principalOf(request), projectId),
    );
    return {
      items: page.items.map(toDeviceResponse),
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next),
    };
  }

  // For whoever enrols a device: a gate stands somewhere, and the enroller may prepare no record.
  @Route(gateLocationsRoute)
  @RequirePermission('attendance_device:manage', projectResource)
  async gateLocations(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listLocationsQuerySchema)) query: ListLocationsQuery,
  ): Promise<LocationPage> {
    const page = await this.locations.list(callerOf(request).tenantId, projectId, query);
    const { nextCursor, limit } = page.page;
    if (nextCursor !== null) {
      const path = GATE_LOCATIONS_PATH.replace('{projectId}', projectId);
      reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
    }
    return page;
  }

  @Route(getDeviceRoute)
  @RequirePermission('attendance_device:view', deviceResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('deviceId', devicePipe) deviceId: string,
  ): Promise<AttendanceDeviceResponse> {
    const device = await this.service.view(
      callerOf(request),
      projectId,
      deviceId,
      deviceViewPolicy(principalOf(request), projectId),
    );
    reply.header('etag', etag(device.rowVersion));
    return toDeviceResponse(device);
  }

  @Route(approveDeviceRoute)
  @HttpCode(200)
  @RequirePermission('attendance_device:approve', deviceResource)
  async approve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('deviceId', devicePipe) deviceId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<AttendanceDeviceResponse> {
    const device = await this.service.approve(
      callerOf(request),
      projectId,
      deviceId,
      parseIfMatch(ifMatch),
    );
    reply.header('etag', etag(device.rowVersion));
    return toDeviceResponse(device);
  }

  @Route(suspendDeviceRoute)
  @HttpCode(200)
  @RequirePermission('attendance_device:manage', deviceResource)
  async suspend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('deviceId', devicePipe) deviceId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonRequestSchema)) body: ReasonRequest,
  ): Promise<AttendanceDeviceResponse> {
    const device = await this.service.suspend(
      callerOf(request),
      projectId,
      deviceId,
      parseIfMatch(ifMatch),
      body.reason,
    );
    reply.header('etag', etag(device.rowVersion));
    return toDeviceResponse(device);
  }

  @Route(resumeDeviceRoute)
  @HttpCode(200)
  @RequirePermission('attendance_device:approve', deviceResource)
  async resume(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('deviceId', devicePipe) deviceId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<AttendanceDeviceResponse> {
    const caller = callerOf(request);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const rowVersion = parseIfMatch(ifMatch);
    let resumed: AttendanceDevice | undefined;
    const { response } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: resumeDeviceRoute.path,
          pathParams: { projectId, deviceId },
          body: request.body,
        }),
        projectId,
        scope: { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      },
      async (tx) => {
        resumed = await this.service.resumeIn(tx, caller, projectId, deviceId, rowVersion);
        return {
          status: 200,
          headers: { etag: etag(resumed.rowVersion), 'content-type': 'application/json' },
          body: toDeviceResponse(resumed),
        };
      },
    );
    if (resumed !== undefined) {
      this.service.logChanged(projectId, 'device.resumed', resumed);
    }
    const device = response.body as AttendanceDeviceResponse;
    reply.header('etag', etag(device.rowVersion));
    return device;
  }

  @Route(revokeDeviceRoute)
  @HttpCode(200)
  @RequirePermission('attendance_device:manage', deviceResource)
  async revoke(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('deviceId', devicePipe) deviceId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonRequestSchema)) body: ReasonRequest,
  ): Promise<AttendanceDeviceResponse> {
    const device = await this.service.revoke(
      callerOf(request),
      projectId,
      deviceId,
      parseIfMatch(ifMatch),
      body.reason,
    );
    reply.header('etag', etag(device.rowVersion));
    return toDeviceResponse(device);
  }
}
