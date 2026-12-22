import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import { getRequestPrincipal, type PrincipalRequest } from './request-principal.js';

/**
 * The signed-in principal as a route argument, and nothing else of the request. An own-data
 * route takes this instead of `@Req`, so its input stays readable by the own-data rule.
 */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<PrincipalRequest>();
    const principal = getRequestPrincipal(request);
    if (principal === undefined) {
      // The guard answers 401 first; this only protects against a route wired without it.
      throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
    }
    return principal;
  },
);
