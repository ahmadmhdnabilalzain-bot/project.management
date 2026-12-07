import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request values that every log line must carry. Stored in
 * AsyncLocalStorage so services never thread them through call signatures.
 */
export interface RequestContext {
  readonly requestId?: string;
  /** Client address as resolved through the trusted proxy hops (`request.ip`). */
  readonly clientIp?: string;
  /** Set once a tenant has been resolved (see `withTenant`). */
  readonly tenantId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function runWithRequestContext<T>(context: RequestContext, run: () => T): T {
  return storage.run(context, run);
}

/** Runs `run` with `tenantId` added to the current context, leaving the caller's context untouched. */
export function runWithTenantContext<T>(tenantId: string, run: () => T): T {
  return storage.run({ ...storage.getStore(), tenantId }, run);
}
