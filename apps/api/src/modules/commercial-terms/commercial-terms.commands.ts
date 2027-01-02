/** `POST` at most once per key (conventions section 4), in one participant-scoped transaction. */
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { TermsCaller, TermsDecisions } from './commercial-terms.decisions.js';
import { termsForbidden } from './commercial-terms.errors.js';

export interface TermsCommand {
  readonly caller: TermsCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface CreateCommand {
  readonly permission: Permission;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly body: Readonly<Record<string, unknown>>;
  /** The record to answer with, or nothing for a `204`: an amount is never stored or repeated. */
  readonly create: (tx: TenantTransaction) => Promise<{ rowVersion: number } | undefined>;
}

export class TermsCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<TermsDecisions, 'may'>,
  ) {}

  create(
    { caller, scope, headers }: TermsCommand,
    command: CreateCommand,
  ): Promise<{ readonly response: StoredResponse; readonly replayed: boolean }> {
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, command.permission)) throw termsForbidden();
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const request = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId: caller.projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: command.routeTemplate,
        pathParams: command.pathParams,
        body: command.body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const created = await command.create(tx);
      if (created === undefined) return { status: 204, headers: {}, body: null };
      return {
        status: 201,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(created.rowVersion),
        },
        body: created,
      };
    });
  }
}
