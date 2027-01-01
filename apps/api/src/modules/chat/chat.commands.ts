/** Writing a message once for each `Idempotency-Key` (docs/api/conventions.md section 4). */
import { type ChatMessage, postChatMessageRoute, type PostMessageRequest } from '@pm/contracts';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { ChatMessages } from './chat.messages.js';
import type { ChatViewer } from './chat.model.js';

export interface PostResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ChatMessage;
}

const HTTP_CREATED = 201;

export class ChatCommands {
  constructor(
    private readonly messages: ChatMessages,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async post(
    viewer: ChatViewer,
    conversationId: string,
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
          routeTemplate: postChatMessageRoute.path,
          pathParams: { projectId: viewer.projectId, conversationId },
          body,
        }),
      },
      async (tx) => ({
        status: HTTP_CREATED,
        headers: { 'content-type': 'application/json' },
        body: await this.messages.post(tx, viewer, conversationId, body),
      }),
      (tx) => this.messages.assertMember(tx, viewer, conversationId),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as ChatMessage,
    };
  }
}
