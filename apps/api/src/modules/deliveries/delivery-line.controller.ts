/** The routes of one received line: its inspection, its material and its disposal. */
import {
  type Delivery,
  disposeDeliveryLineRoute,
  disposeLineRequestSchema,
  type DisposeLineRequest,
  getInspectionChoicesForLineRoute,
  type InspectionChoiceList,
  linkInspectionRequestSchema,
  type LinkInspectionRequest,
  linkLineInspectionRoute,
  lineMaterialRequestSchema,
  type LineMaterialRequest,
  nameLineMaterialRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  callerOf,
  changeDelivery,
  type DeliveryRequest,
  type DeliveryWrite,
  idPipe,
  requires,
} from './delivery.http.js';
import { DeliveryService } from './delivery.service.js';
import { LineInspectionService } from './line-inspection.service.js';
import { LineMaterialService } from './line-material.service.js';

@Controller()
export class DeliveryLineController {
  constructor(
    @Inject(DeliveryService) private readonly service: DeliveryService,
    @Inject(Database) private readonly database: Database,
    @Inject(LineInspectionService) private readonly lines: LineInspectionService,
    @Inject(LineMaterialService) private readonly materials: LineMaterialService,
  ) {}

  @Route(getInspectionChoicesForLineRoute)
  @requires('delivery:edit')
  inspectionChoices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
  ): Promise<InspectionChoiceList> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) =>
      this.lines.choices(tx, caller, deliveryId, lineId),
    );
  }

  @Route(linkLineInspectionRoute)
  @requires('delivery:edit')
  linkInspection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
    @Body(new ZodValidationPipe(linkInspectionRequestSchema)) body: LinkInspectionRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.lines.link(tx, at.caller, { ...at.change, lineId }, body),
    );
  }

  @Route(nameLineMaterialRoute)
  @requires('delivery:edit')
  nameMaterial(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
    @Body(new ZodValidationPipe(lineMaterialRequestSchema)) body: LineMaterialRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.materials.name(tx, at.caller, { ...at.change, lineId }, body),
    );
  }

  @Route(disposeDeliveryLineRoute)
  @HttpCode(200)
  @requires('delivery:edit')
  disposeLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
    @Body(new ZodValidationPipe(disposeLineRequestSchema)) body: DisposeLineRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.lines.dispose(tx, at.caller, { ...at.change, lineId }, body),
    );
  }

  private change(at: DeliveryRequest, write: DeliveryWrite): Promise<Delivery> {
    return changeDelivery(this.database, this.service, at, write);
  }
}
