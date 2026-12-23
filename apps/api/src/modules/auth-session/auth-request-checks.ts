import { Inject, Injectable } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthConfig } from '../../config/index.js';
import { AUTH_CONFIG } from './auth-session.tokens.js';
import { checkCsrf } from './domain/csrf.js';
import { ipHashOf, sessionHash } from './domain/ids.js';
import { AuthAuditService } from './services/auth-audit.service.js';
import { CsrfRejectedError } from './services/auth-errors.js';
import type { CallerContext } from './services/auth-flow.service.js';
import { type LimitedEndpoint, RateLimitedError, RateLimiter } from './services/rate-limiter.js';

/** What every session route checks before it does anything, in one place for every controller. */
@Injectable()
export class AuthRequestChecks {
  constructor(
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuthAuditService) private readonly audit: AuthAuditService,
  ) {}

  /** For keys derived from a key the process already holds (RULINGS section 28). */
  installationKey(): string {
    return this.config.ipPepper;
  }

  callerOf(request: FastifyRequest): CallerContext {
    return { ipHash: ipHashOf(request.ip, this.config.ipPepper), requestId: request.id };
  }

  async requireCsrf(request: FastifyRequest, caller: CallerContext): Promise<void> {
    const reason = checkCsrf({
      method: request.method,
      headers: request.headers,
      publicOrigin: this.config.publicOrigin,
    });
    if (reason !== null) {
      await this.audit.record({
        name: 'auth.csrf.rejected',
        ipHash: caller.ipHash,
        requestId: caller.requestId,
        detail: { reason },
      });
      throw new CsrfRejectedError(reason);
    }
  }

  /** Counts the request; on a 429 it audits, sets `Retry-After` and rethrows for the problem filter. */
  async limit(
    endpoint: LimitedEndpoint,
    caller: CallerContext,
    request: FastifyRequest,
    sessionId: string | undefined,
    reply: FastifyReply,
  ): Promise<void> {
    try {
      await this.limiter.check(endpoint, { ipHash: caller.ipHash, ...clientIdOf(sessionId) });
    } catch (error) {
      if (error instanceof RateLimitedError) {
        await this.auditRateLimit(error, caller, request);
        void reply.header('retry-after', String(error.retryAfterSeconds));
      }
      throw error;
    }
  }

  auditRateLimit(
    error: RateLimitedError,
    caller: CallerContext,
    request: FastifyRequest,
  ): Promise<void> {
    return this.audit.record({
      name: 'auth.rate_limited',
      ipHash: caller.ipHash,
      requestId: request.id,
      detail: { endpoint: error.endpoint, limit: error.scope },
    });
  }
}

export function noStore(reply: FastifyReply): void {
  void reply.header('cache-control', 'no-store');
}

/** Per-client limits count the hash of the session cookie (or sign-in state); without one only the address counts. */
export function clientIdOf(sessionId: string | undefined): { clientId?: string } {
  return sessionId === undefined || sessionId === '' ? {} : { clientId: sessionHash(sessionId) };
}
