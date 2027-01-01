import { Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { keyedPost, toTenderResponse } from '../tendering.commands.js';
import { idParamSchema, type TenderResponse } from '../tendering.contract.js';
import { tenderRequest } from '../tendering.controller.js';
import { issueTenderRoute } from './issue.contract.js';
import { IssueService } from './issue.service.js';

/** HTTP transport of issuing a tender. */
@Controller()
export class IssueController {
  constructor(
    @Inject(IssueService) private readonly service: IssueService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(issueTenderRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', new ZodValidationPipe(idParamSchema)) projectId: string,
    @Param('tenderId', new ZodValidationPipe(idParamSchema)) tenderId: string,
  ): Promise<TenderResponse> {
    const { caller, scope } = tenderRequest(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const result = await keyedPost(
      this.idempotency,
      { caller, scope, headers: request.headers },
      {
        routeTemplate: issueTenderRoute.path,
        pathParams: { projectId, tenderId },
        body: { expectedRowVersion },
        status: 200,
      },
      async (tx) => {
        const tender = await this.service.issue(tx, caller, tenderId, expectedRowVersion);
        return { body: toTenderResponse(tender), etag: formatRowVersionEtag(tender.rowVersion) };
      },
      (tx) => this.service.assertMayIssue(tx, caller, tenderId),
    );
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }
}
