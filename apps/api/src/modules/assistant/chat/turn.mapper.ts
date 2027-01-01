/** Between a stored turn, what the client reads, and what the model is reminded of. */
import {
  type AssistantConversationSummary,
  type AssistantTurnResponse,
  assistantTurnSchema,
} from '@pm/contracts';
import type { ModelMessage } from '../model/model.port.js';
import type { ConversationRow, TurnRow } from './conversation.repository.js';

export function toTurn(row: TurnRow): AssistantTurnResponse {
  return assistantTurnSchema.parse({
    turnId: row.id,
    conversationId: row.conversationId,
    question: row.question,
    askedAt: row.createdAt.toISOString(),
    status: row.status,
    ...(row.answer === null ? {} : { answer: row.answer }),
    ...(row.unavailableReason === null ? {} : { unavailableReason: row.unavailableReason }),
  });
}

export const toConversation = (row: ConversationRow): AssistantConversationSummary => ({
  id: row.id,
  title: row.title,
  lastTurnAt: row.lastTurnAt.toISOString(),
  rowVersion: row.rowVersion,
});

/** Earlier questions, and only the references that were listed: facts are read again if needed. */
export function historyOf(rows: readonly TurnRow[]): ModelMessage[] {
  return rows.flatMap((row) => {
    const refs = (toTurn(row).answer?.parts ?? []).flatMap((part) =>
      part.kind === 'records' ? part.records.map((record) => record.ref) : [],
    );
    return [
      { role: 'user', text: row.question },
      { role: 'assistant', text: `Listed: ${refs.join(', ') || 'nothing'}`, toolCalls: [] },
    ] satisfies ModelMessage[];
  });
}
