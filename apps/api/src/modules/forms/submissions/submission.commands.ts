/** The writes that carry an `Idempotency-Key`: each commits with its key. */
import type { FormSubmissionDetail } from '@pm/contracts';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { SubmissionContext, SubmissionService } from './submission.service.js';

export interface SubmissionAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: FormSubmissionDetail;
}

interface Write {
  readonly context: SubmissionContext;
  readonly keyHeader: string | undefined;
  readonly route: string;
  readonly pathParams: Record<string, string>;
  readonly body: unknown;
  readonly status: number;
  readonly work: (tx: TenantTransaction) => Promise<FormSubmissionDetail>;
}

export class SubmissionCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly submissions: Pick<SubmissionService, 'visible'>,
  ) {}

  async once(write: Write): Promise<SubmissionAnswer> {
    const key = parseIdempotencyKey(write.keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never absent.');
    const { principal, scope } = write.context;
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        scope,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: write.route,
          pathParams: write.pathParams,
          body: write.body,
        }),
      },
      async (tx) => {
        const body = await write.work(tx);
        return {
          status: write.status,
          headers: {
            etag: formatRowVersionEtag(body.rowVersion),
            'content-type': 'application/json',
          },
          body,
        };
      },
      // A key outlives no permission: the stored answer is shown only to who may still read.
      async (tx) => {
        const id = write.pathParams['submissionId'];
        if (id !== undefined) await this.submissions.visible(tx, write.context, id);
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as FormSubmissionDetail,
    };
  }
}
