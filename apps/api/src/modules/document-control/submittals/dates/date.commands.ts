import {
  changeSubmittalDatesRoute,
  type SubmittalDateChange,
  type SubmittalDates,
} from '@pm/contracts';
import { formatRowVersionEtag, parseIfMatch } from '../../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../../platform/database/scope-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
  type IdempotencyService,
} from '../../../../platform/idempotency/index.js';
import type { DateReader, SubmittalDateService } from './date.service.js';

export interface DateCommandRequest extends DateReader {
  readonly scope: RequestScope;
  readonly body: SubmittalDateChange;
  readonly keyHeader: string | undefined;
  readonly ifMatch: string | undefined;
}

export interface DateAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: SubmittalDates;
}

/** The change and its idempotency key commit together. */
export class SubmittalDateCommands {
  constructor(
    private readonly dates: Pick<SubmittalDateService, 'change' | 'assertMayChange'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async change(request: DateCommandRequest): Promise<DateAnswer> {
    const { caller, scope, projectId, submittalId, body, ifMatch } = request;
    const key = parseIdempotencyKey(request.keyHeader, 'required');
    if (key === undefined) throw new Error(`A required ${IDEMPOTENCY_KEY_HEADER} is never absent.`);
    // A missing `If-Match` is answered before anything is read.
    parseIfMatch(ifMatch);
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.tenantId,
        userId: caller.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: changeSubmittalDatesRoute.path,
          pathParams: { projectId, submittalId },
          body,
        }),
      },
      async (tx) => {
        const changed = await this.dates.change(tx, request, body, ifMatch);
        return {
          status: 200,
          headers: {
            etag: formatRowVersionEtag(changed.version),
            'content-type': 'application/json',
          },
          body: changed,
        };
      },
      // A key outlives no permission.
      (tx) => this.dates.assertMayChange(tx, request, body.change),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as SubmittalDates,
    };
  }
}
