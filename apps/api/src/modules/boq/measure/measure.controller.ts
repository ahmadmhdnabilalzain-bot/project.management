import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type BoqMeasured,
  type BoqMeasurement,
  type BoqScale,
  type BoqSheetMeasures,
  boqSheetMeasuresQuerySchema,
  carryBoqMeasuredRoute,
  createBoqMeasurementRoute,
  type CreateBoqMeasurement,
  createBoqMeasurementSchema,
  deleteBoqMeasurementRoute,
  getBoqSheetMeasuresRoute,
  listBoqMeasuredRoute,
  putBoqScaleRoute,
  type PutBoqScale,
  putBoqScaleSchema,
  updateBoqMeasurementRoute,
  type UpdateBoqMeasurement,
  updateBoqMeasurementSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { BoqCaller } from '../boq.access.js';
import { commandOf, idPipe, NO_STORE } from '../boq.http.js';
import { BoqMeasureService } from './measure.service.js';
import { BoqMeasuredService } from './measured.service.js';

type Work<T> = (tx: TenantTransaction, caller: BoqCaller) => Promise<T>;

/** Measuring on a drawing. The service decides who may do what. */
@Controller()
export class BoqMeasureController {
  constructor(
    @Inject(BoqMeasureService) private readonly measures: BoqMeasureService,
    @Inject(BoqMeasuredService) private readonly bills: BoqMeasuredService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getBoqSheetMeasuresRoute)
  @AuthorisedInService()
  sheet(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Query(new ZodValidationPipe(boqSheetMeasuresQuerySchema))
    query: z.infer<typeof boqSheetMeasuresQuerySchema>,
  ): Promise<BoqSheetMeasures> {
    reply.header('cache-control', NO_STORE);
    return this.run(request, projectId, (tx, caller) =>
      this.measures.sheet(tx, caller, { drawingId, revisionId }, query.page),
    );
  }

  @Route(putBoqScaleRoute)
  @AuthorisedInService()
  async putScale(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putBoqScaleSchema)) body: PutBoqScale,
  ): Promise<BoqScale> {
    // The first scale of a page has no version to match.
    const version = ifMatch === undefined ? undefined : parseIfMatch(ifMatch);
    const scale = await this.run(request, projectId, (tx, caller) =>
      this.measures.putScale(tx, caller, { drawingId, revisionId }, body, version),
    );
    return tagged(reply, scale);
  }

  @Route(createBoqMeasurementRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Body(new ZodValidationPipe(createBoqMeasurementSchema)) body: CreateBoqMeasurement,
  ): Promise<BoqMeasurement> {
    const measurement = await this.run(request, projectId, (tx, caller) =>
      this.measures.create(tx, caller, { drawingId, revisionId }, body),
    );
    reply.status(201);
    return tagged(reply, measurement);
  }

  @Route(updateBoqMeasurementRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('measurementId', idPipe) measurementId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateBoqMeasurementSchema)) body: UpdateBoqMeasurement,
  ): Promise<BoqMeasurement> {
    const version = parseIfMatch(ifMatch);
    const measurement = await this.run(request, projectId, (tx, caller) =>
      this.measures.update(tx, caller, { drawingId, revisionId }, measurementId, body, version),
    );
    return tagged(reply, measurement);
  }

  @Route(deleteBoqMeasurementRoute)
  @AuthorisedInService()
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Param('measurementId', idPipe) measurementId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<void> {
    const version = parseIfMatch(ifMatch);
    await this.run(request, projectId, (tx, caller) =>
      this.measures.remove(tx, caller, { drawingId, revisionId }, measurementId, version),
    );
  }

  @Route(listBoqMeasuredRoute)
  @AuthorisedInService()
  measured(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
  ): Promise<BoqMeasured> {
    reply.header('cache-control', NO_STORE);
    return this.run(request, projectId, (tx, caller) => this.bills.measured(tx, caller, billId));
  }

  @Route(carryBoqMeasuredRoute)
  @AuthorisedInService()
  async carry(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('billId', idPipe) billId: string,
    @Param('itemId', idPipe) itemId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ quantity: string; rowVersion: number }> {
    const version = parseIfMatch(ifMatch);
    const carried = await this.run(request, projectId, (tx, caller) =>
      this.bills.carry(tx, caller, billId, itemId, version),
    );
    return tagged(reply, carried);
  }

  private run<T>(request: FastifyRequest, projectId: string, work: Work<T>): Promise<T> {
    const { caller, scope } = commandOf(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, caller));
  }
}

function tagged<T extends { rowVersion: number }>(reply: FastifyReply, body: T): T {
  reply.header('etag', formatRowVersionEtag(body.rowVersion)).header('cache-control', NO_STORE);
  return body;
}
