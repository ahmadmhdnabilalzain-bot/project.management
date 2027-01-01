import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  addSampleLogEntryRoute,
  createMaterialSampleRequestSchema,
  createMaterialSampleRoute,
  getMaterialSampleChoicesRoute,
  type MaterialSampleChoices,
  type CreateMaterialSampleRequest,
  getMaterialSampleRoute,
  type MaterialSample,
  type MaterialSampleFields,
  materialSampleFieldsSchema,
  type SampleLogEntryRequest,
  sampleLogEntryRequestSchema,
  saveMaterialSampleRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../platform/idempotency/index.js';
import { contextOf, submittalRouteResource } from '../document-control/index.js';
import { type SampleAnswer, SampleCommands } from './sample.commands.js';
import { SampleService } from './sample.service.js';

const id = new ZodValidationPipe(z.uuid());

function answer(reply: FastifyReply, { status, headers, body }: SampleAnswer): MaterialSample {
  reply.status(status).headers(headers);
  return body;
}

const etagged = (reply: FastifyReply, sample: MaterialSample): MaterialSample => {
  reply.header('etag', formatRowVersionEtag(sample.rowVersion));
  return sample;
};

/** A sample is a submittal, so its routes ask the submittal's permissions. */
@Controller()
export class SamplesController {
  constructor(
    @Inject(SampleService) private readonly samples: SampleService,
    @Inject(SampleCommands) private readonly commands: SampleCommands,
  ) {}

  @Route(createMaterialSampleRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(createMaterialSampleRequestSchema))
    body: CreateMaterialSampleRequest,
  ): Promise<MaterialSample> {
    const context = { ...contextOf(request, projectId), projectId };
    return answer(reply, await this.commands.create(context, key, body));
  }

  @Route(getMaterialSampleChoicesRoute)
  @RequirePermission('submittal:create', submittalRouteResource('submittal:create'))
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', id) projectId: string,
  ): Promise<MaterialSampleChoices> {
    return this.samples.choices({ ...contextOf(request, projectId), projectId });
  }

  @Route(getMaterialSampleRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('submittalId', id) submittalId: string,
  ): Promise<MaterialSample> {
    const context = { ...contextOf(request, projectId), projectId };
    return etagged(reply, await this.samples.get(context, submittalId));
  }

  @Route(saveMaterialSampleRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('submittalId', id) submittalId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(materialSampleFieldsSchema)) body: MaterialSampleFields,
  ): Promise<MaterialSample> {
    const context = { ...contextOf(request, projectId), projectId };
    const target = { id: submittalId, version: parseIfMatch(ifMatch) };
    return etagged(reply, await this.samples.save(context, target, body));
  }

  @Route(addSampleLogEntryRoute)
  @RequirePermission('submittal:edit', submittalRouteResource('submittal:edit'))
  async addLogEntry(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('submittalId', id) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(sampleLogEntryRequestSchema)) body: SampleLogEntryRequest,
  ): Promise<MaterialSample> {
    const context = { ...contextOf(request, projectId), projectId };
    return answer(reply, await this.commands.addLogEntry(context, submittalId, key, body));
  }
}
