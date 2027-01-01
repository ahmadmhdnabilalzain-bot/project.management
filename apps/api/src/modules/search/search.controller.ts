import { Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  PROBLEM_CODES,
  type SearchQuery,
  searchQuerySchema,
  type SearchResponse,
  searchRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { SearchRateLimitedError } from './search.guard.js';
import { SearchService } from './search.service.js';

@Controller()
export class SearchController {
  constructor(@Inject(SearchService) private readonly service: SearchService) {}

  /**
   * Any person seated on the project may ask; what is found is decided per record by the module
   * that owns it, so there is no one permission for the route.
   */
  @Route(searchRoute)
  @AuthorisedInService()
  async search(
    @Param('projectId', new ZodValidationPipe(z.uuid())) projectId: string,
    @Query(new ZodValidationPipe(searchQuerySchema)) query: SearchQuery,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SearchResponse> {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined) {
      // The guard answers 401 first; this only protects against a route wired without it.
      throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
    }
    if (scope === undefined) throw new Error('A project route has no request scope.');
    // The database takes no NUL in a text, and no record holds one.
    if (query.q.includes('\u0000')) {
      throw new DomainError(
        PROBLEM_CODES.validationFailed,
        422,
        'The query holds a NUL character.',
      );
    }
    // What a person may read can be taken away: no copy of an answer is kept anywhere.
    void reply.header('cache-control', 'no-store');
    try {
      return await this.service.search({ principal, projectId }, scope, query);
    } catch (error) {
      if (error instanceof SearchRateLimitedError) {
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }
}
