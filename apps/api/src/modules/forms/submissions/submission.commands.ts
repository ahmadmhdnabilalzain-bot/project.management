/**
 * The writes that carry an `Idempotency-Key`: each commits with its key. The key keeps only which
 * form was written, never its answers: with their revisions they pass what a key may hold. A replay
 * reads the form again, so it shows what the caller may read now.
 */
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
    private readonly submissions: Pick<SubmissionService, 'get'>,
  ) {}

  async once(write: Write): Promise<SubmissionAnswer> {
    const key = parseIdempotencyKey(write.keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never absent.');
    const { principal, scope } = write.context;
    let written: FormSubmissionDetail | undefined;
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
        written = await write.work(tx);
        return {
          status: write.status,
          headers: { 'content-type': 'application/json' },
          body: { id: written.id },
        };
      },
    );
    const body = written ?? (await this.submissions.get(write.context, storedId(response.body)));
    return {
      status: response.status,
      headers: {
        ...response.headers,
        etag: formatRowVersionEtag(body.rowVersion),
        ...(replayed ? { 'idempotent-replayed': 'true' } : {}),
      },
      body,
    };
  }
}

/** Keys written before the answers were left out hold the whole form, which has the id too. */
const storedId = (body: unknown): string => (body as { readonly id: string }).id;
