import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { Observable } from 'rxjs';
import { MAX_DEPTH } from '../audit/canonical-json.js';
import { RequestValidationError } from '../errors/request-validation.error.js';

/** The request fingerprint holds the body one level down, inside its own envelope. */
const MAX_BODY_DEPTH = MAX_DEPTH - 1;

/** True when a value sits deeper than the canonical JSON of a request allows. Iterative. */
export function exceedsBodyDepth(body: unknown): boolean {
  const pending: { readonly value: unknown; readonly depth: number }[] = [
    { value: body, depth: 0 },
  ];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, depth } = next;
    if (depth > MAX_BODY_DEPTH) return true;
    // Raw bytes (signed device messages) are one value, parsed and bounded by their handler.
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) continue;
    for (const child of Object.values(value)) pending.push({ value: child, depth: depth + 1 });
  }
  return false;
}

/**
 * Refuses a deeply nested body with a 400 on every route, before a handler hashes it for
 * idempotency or audit, where the same nesting would surface as a server error.
 */
@Injectable()
export class BodyDepthInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { body } = context.switchToHttp().getRequest<FastifyRequest>();
    if (exceedsBodyDepth(body)) {
      throw new RequestValidationError([
        { path: 'body', message: `Nest at most ${String(MAX_BODY_DEPTH)} levels.` },
      ]);
    }
    return next.handle();
  }
}
