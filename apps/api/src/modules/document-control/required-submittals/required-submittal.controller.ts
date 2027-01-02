import { Body, HttpCode, Inject, Param, Query, Req, Controller } from '@nestjs/common';
import {
  type AcceptRequiredSubmittal,
  acceptRequiredSubmittalRoute,
  acceptRequiredSubmittalSchema,
  type BookQuery,
  bookQuerySchema,
  type BookReadingResponse,
  listRequiredSubmittalsRoute,
  readSpecificationBookRoute,
  type RequiredSubmittal,
  type RequiredSubmittals,
  withdrawRequiredSubmittalRoute,
} from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { requirementWriter } from '../requirements/requirement.access.js';
import { submittalRouteResource } from '../submittals/submittal.resource.js';
import { type BookCaller, RequiredSubmittalService } from './required-submittal.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const view = 'requirement:view';
const manage = 'requirement:manage';

function callerOf(request: FastifyRequest, projectId: string): BookCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) throw new Error('A guarded route has no principal.');
  return { principal, projectId, userId: principal.userId };
}

const writerOf = ({ principal, projectId }: BookCaller) =>
  requirementWriter(principal, projectId, manage);

@Controller()
export class RequiredSubmittalController {
  constructor(
    @Inject(RequiredSubmittalService) private readonly required: RequiredSubmittalService,
  ) {}

  @Route(readSpecificationBookRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(bookQuerySchema)) query: BookQuery,
  ): Promise<BookReadingResponse> {
    return this.required.read(callerOf(request, projectId), query);
  }

  @Route(acceptRequiredSubmittalRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  accept(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(acceptRequiredSubmittalSchema)) body: AcceptRequiredSubmittal,
  ): Promise<RequiredSubmittal> {
    const caller = callerOf(request, projectId);
    return this.required.accept(caller, body, writerOf(caller));
  }

  @Route(listRequiredSubmittalsRoute)
  @RequirePermission(view, submittalRouteResource(view))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<RequiredSubmittals> {
    return this.required.list(callerOf(request, projectId));
  }

  @Route(withdrawRequiredSubmittalRoute)
  @RequirePermission(manage, submittalRouteResource(manage))
  @HttpCode(200)
  withdraw(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('requiredSubmittalId', idPipe) id: string,
  ): Promise<RequiredSubmittal> {
    const caller = callerOf(request, projectId);
    return this.required.withdraw(caller, id, writerOf(caller));
  }
}
