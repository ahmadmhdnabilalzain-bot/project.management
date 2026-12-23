import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { Database } from '../database/database.js';
import type { RequestScope } from '../database/scope-transaction.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import {
  IdempotencyInProgressError,
  IdempotencyKeyReusedError,
  IdempotentResponseNotStorableError,
} from './idempotency.errors.js';
import {
  DEFAULT_IDEMPOTENCY_OPTIONS,
  IDEMPOTENCY_OPTIONS,
  IDEMPOTENCY_STORE,
  type IdempotencyOptions,
} from './idempotency.options.js';
import { redactKey } from './idempotency-key.js';
import {
  type IdempotencyScope,
  type IdempotencyStore,
  PostgresIdempotencyStore,
  type StoredResponse,
} from './idempotency.store.js';

/** SQLSTATE `lock_not_available`: raised when a wait exceeds `lock_timeout`. */
const LOCK_NOT_AVAILABLE = '55P03';
/** Headers kept for replay (conventions section 4.3). Anything else is dropped. */
const REPLAYED_HEADERS = ['location', 'etag', 'content-type'] as const;
const HTTP_OK_FLOOR = 200;
const HTTP_OK_CEILING = 299;
const CLAIM_ATTEMPTS = 2;
const FINGERPRINT_LOG_CHARS = 8;

/** An authorised request, ready for the replay check. Authentication and authorisation already happened. */
export interface IdempotentRequest {
  readonly tenantId: string;
  /** The tenant-scoped `users.id` of the session's active tenant, never the global identity id. */
  readonly userId: string;
  /**
   * The project a request acts on, when the work touches tables of class WSH, GRT, PRV or CON. The
   * key row and the business change then share one `withScope` transaction (tenant and project
   * bound); without it the transaction is a plain `withTenant` one.
   */
  readonly projectId?: string;
  readonly key: string;
  /** From `fingerprintRequest`. */
  readonly fingerprint: string;
  /** For work on party-scoped tables: the key and the work then run in this scope. */
  readonly scope?: RequestScope;
}

export interface IdempotencyResult {
  readonly response: StoredResponse;
  /** True when `response` is the stored answer of an earlier request and `work` did not run. */
  readonly replayed: boolean;
}

/** The scope the key row and the work run in, or undefined for a plain tenant transaction. */
function requestScopeOf({
  tenantId,
  projectId,
  scope,
}: IdempotentRequest): RequestScope | undefined {
  if (scope === undefined) {
    return projectId === undefined ? undefined : { tenantId, projectId };
  }
  if (scope.tenantId !== tenantId) {
    throw new Error('The request scope and the idempotency key name another tenant.');
  }
  if (projectId !== undefined && scope.projectId !== projectId) {
    throw new Error('The request scope and the request name another project.');
  }
  return scope;
}

/**
 * A key belongs to the company that used it first: for a request made for a company, the stored
 * fingerprint covers that company too, so another one is told the key is reused.
 */
function storedFingerprint({ fingerprint, scope }: IdempotentRequest): string {
  return scope?.partyOrgId === undefined
    ? fingerprint
    : createHash('sha256').update(`${fingerprint}:${scope.partyOrgId}`).digest('hex');
}

/**
 * Runs a state-changing request at most once per key (docs/api/conventions.md
 * section 4, leader ruling R6).
 *
 * Call it AFTER authentication, authorisation and step-up (the guards run
 * before the handler) and BEFORE any state check: on a replay `work` does not
 * run, so preconditions, references and rules are not evaluated again.
 *
 * `work` runs in the same tenant transaction as the key row. It returns the
 * 2xx response to send. A thrown error (any 4xx or 5xx) rolls back the
 * business change and the key together, so the next retry is a first use.
 */
@Injectable()
export class IdempotencyService {
  constructor(
    @Inject(Database) private readonly database: Pick<Database, 'withTenant' | 'withScope'>,
    @InjectPinoLogger(IdempotencyService.name)
    private readonly logger: Pick<PinoLogger, 'info' | 'warn'>,
    @Optional()
    @Inject(IDEMPOTENCY_STORE)
    private readonly store: IdempotencyStore = new PostgresIdempotencyStore(),
    @Optional()
    @Inject(IDEMPOTENCY_OPTIONS)
    private readonly options: IdempotencyOptions = DEFAULT_IDEMPOTENCY_OPTIONS,
  ) {}

  async execute(
    request: IdempotentRequest,
    work: (tx: TenantTransaction) => Promise<StoredResponse>,
    /**
     * For permission that depends on the record, where no guard decided it: runs before the key is
     * read, so a stored answer is never replayed to a caller who may no longer see it. It throws to
     * refuse.
     */
    authorise?: (tx: TenantTransaction) => Promise<unknown>,
  ): Promise<IdempotencyResult> {
    const scope: IdempotencyScope = {
      tenantId: request.tenantId,
      userId: request.userId,
      key: request.key,
    };
    // Only a lock timeout during the claim means "another request holds this key".
    // A lock wait inside `work` belongs to the business change and keeps its own error.
    const progress: { phase: 'claim' | 'work' } = { phase: 'claim' };
    const requestScope = requestScopeOf(request);
    const transaction = <T>(fn: (tx: TenantTransaction) => Promise<T>): Promise<T> =>
      requestScope === undefined
        ? this.database.withTenant(request.tenantId, fn)
        : this.database.withScope(requestScope, fn);
    try {
      return await transaction(async (tx) => {
        await authorise?.(tx);
        const replay = await this.claim(tx, scope, storedFingerprint(request));
        progress.phase = 'work';
        if (replay !== null) {
          this.logger.info(this.logFields(request), 'Idempotent request replayed');
          return { response: replay, replayed: true };
        }
        const response = this.toStorable(await work(tx));
        await this.store.record(tx, scope, response);
        return { response, replayed: false };
      });
    } catch (error) {
      if (progress.phase === 'claim' && isLockTimeout(error)) {
        this.logger.warn(this.logFields(request), 'Idempotency key is held by another request');
        throw new IdempotencyInProgressError(this.options.retryAfterSeconds);
      }
      throw error;
    }
  }

  /**
   * The stored answer of this request, or `null` while there is none. For work that must not run
   * inside a transaction (object storage, a scanner): look here first, do the work, then keep the
   * answer with {@link execute}. `authorise` as there.
   */
  async replay(
    request: IdempotentRequest,
    authorise?: () => Promise<unknown>,
  ): Promise<StoredResponse | null> {
    await authorise?.();
    const scope = { tenantId: request.tenantId, userId: request.userId, key: request.key };
    const requestScope = requestScopeOf(request);
    const find = (tx: TenantTransaction) => this.store.find(tx, scope);
    const stored = await (requestScope === undefined
      ? this.database.withTenant(request.tenantId, find)
      : this.database.withScope(requestScope, find));
    if (stored === null) return null;
    if (stored.fingerprint !== storedFingerprint(request)) {
      this.logger.info(this.logFields(request), 'Idempotency key reused with a different request');
      throw new IdempotencyKeyReusedError();
    }
    this.logger.info(this.logFields(request), 'Idempotent request replayed');
    return stored.response;
  }

  /** Returns the stored response to replay, or `null` when this request owns the key and must run. */
  private async claim(
    tx: TenantTransaction,
    scope: IdempotencyScope,
    fingerprint: string,
  ): Promise<StoredResponse | null> {
    const previousLockTimeout = await this.store.readLockTimeout(tx);
    await this.store.setLockTimeout(tx, `${String(this.options.lockTimeoutMs)}ms`);
    for (let attempt = 1; attempt <= CLAIM_ATTEMPTS; attempt += 1) {
      if (await this.store.claim(tx, scope, fingerprint, this.options.retentionSeconds)) {
        // The bound applies to the wait for another request's key, not to the business change.
        await this.store.setLockTimeout(tx, previousLockTimeout);
        return null;
      }
      const stored = await this.store.find(tx, scope);
      if (stored !== null) {
        await this.store.setLockTimeout(tx, previousLockTimeout);
        if (stored.fingerprint !== fingerprint) {
          this.logger.info(
            { tenantId: scope.tenantId, userId: scope.userId, key: redactKey(scope.key) },
            'Idempotency key reused with a different request',
          );
          throw new IdempotencyKeyReusedError();
        }
        return stored.response;
      }
      // The owner's row vanished between our conflict and our read (purged just now): claim again.
    }
    throw new IdempotencyInProgressError(this.options.retryAfterSeconds);
  }

  /** Only a 2xx with a body within the limit is storable, with allow-listed headers. */
  private toStorable(response: StoredResponse): StoredResponse {
    if (response.status < HTTP_OK_FLOOR || response.status > HTTP_OK_CEILING) {
      throw new IdempotentResponseNotStorableError(
        `status ${String(response.status)} is not 2xx; throw an error instead of returning it`,
      );
    }
    const body = response.body === undefined ? null : response.body;
    if (body !== null) {
      const size = Buffer.byteLength(JSON.stringify(body), 'utf8');
      if (size > this.options.maxBodyBytes) {
        throw new IdempotentResponseNotStorableError(
          `body is ${String(size)} bytes, the limit is ${String(this.options.maxBodyBytes)}`,
        );
      }
    }
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers)) {
      const lower = name.toLowerCase();
      if ((REPLAYED_HEADERS as readonly string[]).includes(lower)) {
        headers[lower] = value;
      }
    }
    return { status: response.status, headers, body };
  }

  /** Identifiers only: the key and fingerprint are replay credentials, so they appear truncated. */
  private logFields(request: IdempotentRequest): Record<string, string> {
    return {
      tenantId: request.tenantId,
      userId: request.userId,
      key: redactKey(request.key),
      fingerprint: request.fingerprint.slice(0, FINGERPRINT_LOG_CHARS),
    };
  }
}

function isLockTimeout(error: unknown): boolean {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === LOCK_NOT_AVAILABLE
  );
}
