import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getHandoverMeterRoute,
  getHandoverSettingsRoute,
  type HandoverMeter,
  type HandoverAttestationList,
  type HandoverSettings,
  listHandoverAttestationsRoute,
  recordHandoverAttestationRoute,
  recordHandoverAttestationSchema,
  type RecordHandoverAttestation,
  revokeHandoverAttestationRoute,
  updateHandoverSettingsRoute,
  updateHandoverSettingsSchema,
  type UpdateHandoverSettings,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { HandoverAttestationService } from './handover-attestation.service.js';
import { HandoverCommands } from './handover.commands.js';
import { HandoverMeterService } from './handover-meter.service.js';
import { HandoverSettingsService } from './handover-settings.service.js';
import { handoverRequest, idPipe, send } from './handover.request.js';

const versioned = (reply: FastifyReply, settings: HandoverSettings): HandoverSettings => {
  // The defaults have no version to name.
  if (settings.rowVersion > 0) reply.header('etag', formatRowVersionEtag(settings.rowVersion));
  return settings;
};

/** The meter, the settings and the employer's attestations. */
@Controller()
export class HandoverController {
  constructor(
    @Inject(HandoverMeterService) private readonly meters: HandoverMeterService,
    @Inject(HandoverSettingsService) private readonly settings: HandoverSettingsService,
    @Inject(HandoverAttestationService) private readonly attestations: HandoverAttestationService,
    @Inject(HandoverCommands) private readonly commands: HandoverCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getHandoverMeterRoute)
  @AuthorisedInService()
  async meter(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<HandoverMeter> {
    const { caller, scope } = handoverRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.meters.read(tx, caller));
  }

  @Route(getHandoverSettingsRoute)
  @AuthorisedInService()
  async getSettings(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<HandoverSettings> {
    const { caller, scope } = handoverRequest(request, projectId);
    return versioned(
      reply,
      await this.database.withScope(scope, (tx) => this.settings.get(tx, caller)),
    );
  }

  @Route(updateHandoverSettingsRoute)
  @AuthorisedInService()
  async updateSettings(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(updateHandoverSettingsSchema)) body: UpdateHandoverSettings,
  ): Promise<HandoverSettings> {
    const { caller, scope } = handoverRequest(request, projectId);
    const header = request.headers['if-match'];
    const ifMatch = header === undefined ? undefined : parseIfMatch(header);
    return versioned(
      reply,
      await this.database.withScope(scope, (tx) => this.settings.update(tx, caller, body, ifMatch)),
    );
  }

  @Route(listHandoverAttestationsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<HandoverAttestationList> {
    const { caller, scope } = handoverRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.attestations.list(tx, caller));
  }

  @Route(recordHandoverAttestationRoute)
  @AuthorisedInService()
  async record(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(recordHandoverAttestationSchema)) body: RecordHandoverAttestation,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.recordAttestation(command, body));
  }

  @Route(revokeHandoverAttestationRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async revoke(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('attestationId', idPipe) attestationId: string,
  ): Promise<unknown> {
    const command = { ...handoverRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.revokeAttestation(command, attestationId));
  }
}
