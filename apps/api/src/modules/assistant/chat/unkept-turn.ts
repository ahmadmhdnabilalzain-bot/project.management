/**
 * A tenant that keeps nothing has no turn left to replay. The platform's idempotency store keeps
 * the key and a digest of the request, never a word of it, so a retry is not asked and charged again.
 */
import { createHash } from 'node:crypto';
import type { AskAssistantRequest } from '@pm/contracts';
import type { IdempotentRequest } from '../../../platform/idempotency/idempotency.service.js';
import type { Asker } from './asker.js';

const NO_CONTENT = 204;

export const UNKEPT_ANSWER = { status: NO_CONTENT, headers: {}, body: null } as const;

export function unkeptTurnRequest(
  { principal, projectId, scope }: Asker,
  requestKey: string,
  { question, conversationId }: AskAssistantRequest,
): IdempotentRequest {
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    projectId,
    key: requestKey,
    fingerprint: createHash('sha256')
      .update(JSON.stringify(['assistant.ask', projectId, question, conversationId ?? null]))
      .digest('hex'),
    scope,
  };
}
