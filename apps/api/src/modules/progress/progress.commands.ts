import {
  recordProgressEntryRoute,
  type RecordProgressEntry,
  verifyProgressEntryRoute,
  type VerifyProgressEntry,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { ProgressCaller, ProgressService } from './progress.service.js';

export interface CommandRequest {
  readonly caller: ProgressCaller;
  readonly projectId: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface CommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

const HTTP_CREATED = 201;

/**
 * The idempotent shell of the two commands (conventions section 4): key, fingerprint, replay, and
 * one project-scoped transaction around the service call.
 */
export class ProgressCommands {
  constructor(
    private readonly service: ProgressService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  recordEntry(request: CommandRequest, body: RecordProgressEntry): Promise<CommandResult> {
    return this.run(request, { template: recordProgressEntryRoute.path, params: {}, body }, (tx) =>
      this.service.recordEntry(tx, request.caller, request.projectId, body),
    );
  }

  verify(
    request: CommandRequest,
    entryId: string,
    body: VerifyProgressEntry,
  ): Promise<CommandResult> {
    return this.run(
      request,
      { template: verifyProgressEntryRoute.path, params: { entryId }, body },
      (tx) =>
        // Read inside the work: a replay returns the stored answer and re-checks no version.
        this.service.verify(tx, request.caller, request.projectId, entryId, body, () =>
          parseIfMatch(request.headers['if-match']),
        ),
    );
  }

  private run(
    request: CommandRequest,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<{ readonly rowVersion: number }>,
  ): Promise<CommandResult> {
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    return this.idempotency.execute(
      {
        tenantId: request.caller.tenantId,
        userId: request.caller.userId,
        projectId: request.projectId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.template,
          pathParams: { projectId: request.projectId, ...route.params },
          body: route.body,
        }),
      },
      async (tx) => {
        const body = await work(tx);
        return {
          status: HTTP_CREATED,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(body.rowVersion),
          },
          body,
        };
      },
    );
  }
}
