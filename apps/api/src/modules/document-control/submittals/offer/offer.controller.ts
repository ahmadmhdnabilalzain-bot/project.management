import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getComparisonRoute,
  saveOfferRoute,
  saveOfferSchema,
  type SaveOffer,
  type SubmittalComparison,
  type SubmittalDetail,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../../platform/concurrency/index.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { contextOf } from '../submittal.controller.js';
import { toSubmittalDetail } from '../submittal.mapper.js';
import { submittalRouteResource } from '../submittal.resource.js';
import { SubmittalOfferService } from './offer.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class SubmittalOfferController {
  constructor(@Inject(SubmittalOfferService) private readonly offers: SubmittalOfferService) {}

  @Route(saveOfferRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(saveOfferSchema)) body: SaveOffer,
  ): Promise<SubmittalDetail> {
    const { caller, access } = contextOf(request, projectId);
    const target = { id: submittalId, version: parseIfMatch(ifMatch) };
    const submittal = await this.offers.save(caller, projectId, access, target, body);
    reply.header('etag', formatRowVersionEtag(submittal.rowVersion));
    return toSubmittalDetail(submittal, { caller, access });
  }

  @Route(getComparisonRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async comparison(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Param('revisionId', idPipe) revisionId: string,
  ): Promise<SubmittalComparison> {
    const { caller, access } = contextOf(request, projectId);
    return this.offers.comparison(caller, projectId, access, { id: submittalId, revisionId });
  }
}
