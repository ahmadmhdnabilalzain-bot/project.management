/**
 * Writing in a thread once for each `Idempotency-Key`. The key's row holds the message's id only,
 * and a repeat is answered only to whoever still sees the record.
 */
import { postChatThreadMessageRoute, type PostMessageRequest } from '@pm/contracts';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { PostResult } from './chat.commands.js';
import type { ChatViewer } from './chat.model.js';
import type { ChatThreads, ThreadRef } from './chat.threads.js';

const HTTP_CREATED = 201;

export class ChatThreadCommands {
  constructor(
    private readonly threads: ChatThreads,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async post(
    viewer: ChatViewer,
    ref: ThreadRef,
    body: PostMessageRequest,
    header: string | readonly string[] | undefined,
  ): Promise<PostResult> {
    const key = parseIdempotencyKey(header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: viewer.tenantId,
        userId: viewer.userId,
        key,
        scope: viewer.scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: postChatThreadMessageRoute.path,
          pathParams: { projectId: viewer.projectId, ...ref },
          body,
        }),
      },
      async (tx) => ({
        status: HTTP_CREATED,
        headers: { 'content-type': 'application/json' },
        body: { messageId: (await this.threads.post(tx, viewer, ref, body)).id },
      }),
      (tx) => this.threads.assertSees(tx, viewer, ref),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      messageId: (response.body as { messageId: string }).messageId,
    };
  }
}
