import { Body, Controller, Headers, Inject, Param, Req } from '@nestjs/common';
import {
  deletePointAnswerRoute,
  deletePointVerdictRoute,
  listPointsRoute,
  type PointsResponse,
  putPointAnswerRequestSchema,
  putPointAnswerRoute,
  putPointAnswersRequestSchema,
  putPointAnswersRoute,
  putPointVerdictRequestSchema,
  putPointVerdictRoute,
  type PutPointAnswerRequest,
  type PutPointAnswersRequest,
  type PutPointVerdictRequest,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { requestOf } from '../markup/markup.controller.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { CloseoutService } from './closeout.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const revisionPipe = new ZodValidationPipe(z.coerce.number().int().min(1).max(100_000));

/** As for marks: reading the submittal is the route's right, the service decides the rest. */
const view = () => RequirePermission('submittal:view', submittalRouteResource('submittal:view'));

const optionalVersion = (header: string | undefined) =>
  header === undefined ? undefined : parseIfMatch(header);

@Controller()
export class CloseoutController {
  constructor(@Inject(CloseoutService) private readonly closeout: CloseoutService) {}

  @Route(listPointsRoute)
  @view()
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
  ): Promise<PointsResponse> {
    return this.closeout.list(requestOf(request, projectId, submittalId, revisionNo));
  }

  @Route(putPointAnswerRoute)
  @view()
  answer(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('pointId', idPipe) pointId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putPointAnswerRequestSchema)) body: PutPointAnswerRequest,
  ): Promise<PointsResponse> {
    return this.closeout.putAnswer(
      requestOf(request, projectId, submittalId, revisionNo),
      pointId,
      optionalVersion(ifMatch),
      body,
    );
  }

  @Route(deletePointAnswerRoute)
  @view()
  removeAnswer(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('pointId', idPipe) pointId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<PointsResponse> {
    return this.closeout.deleteAnswer(
      requestOf(request, projectId, submittalId, revisionNo),
      pointId,
      parseIfMatch(ifMatch),
    );
  }

  @Route(putPointAnswersRoute)
  @view()
  answerMany(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Body(new ZodValidationPipe(putPointAnswersRequestSchema)) body: PutPointAnswersRequest,
  ): Promise<PointsResponse> {
    return this.closeout.putAnswers(requestOf(request, projectId, submittalId, revisionNo), body);
  }

  @Route(putPointVerdictRoute)
  @view()
  judge(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('pointId', idPipe) pointId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putPointVerdictRequestSchema)) body: PutPointVerdictRequest,
  ): Promise<PointsResponse> {
    return this.closeout.putVerdict(
      requestOf(request, projectId, submittalId, revisionNo),
      pointId,
      optionalVersion(ifMatch),
      body,
    );
  }

  @Route(deletePointVerdictRoute)
  @view()
  removeVerdict(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionNo', revisionPipe) revisionNo: number,
    @Param('pointId', idPipe) pointId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<PointsResponse> {
    return this.closeout.deleteVerdict(
      requestOf(request, projectId, submittalId, revisionNo),
      pointId,
      parseIfMatch(ifMatch),
    );
  }
}
