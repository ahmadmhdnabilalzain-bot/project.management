import { Controller, Inject, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { idParamSchema } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import { type ComparisonResponse, getComparisonRoute } from './comparison.contract.js';
import { ComparisonService } from './comparison.service.js';

/** HTTP transport of the price comparison. */
@Controller()
export class ComparisonController {
  constructor(
    @Inject(ComparisonService) private readonly service: ComparisonService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getComparisonRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<ComparisonResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.service.get(tx, caller, tenderId));
  }
}
