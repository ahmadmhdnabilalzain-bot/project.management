/** The database holds the chat rules (ADR-0005 Amendment 10): its refusals, in words. */
import { constraintOf } from '../../platform/database/pg-errors.js';
import type { DomainError } from '../../platform/errors/domain-error.js';
import { conversationReadOnly } from './chat.errors.js';

const REFUSALS: Readonly<Record<string, () => DomainError>> = {
  chat_channel_no_consultant: conversationReadOnly,
};

/** Runs chat work, turning a rule the database refused into its answer. */
export async function asChatAnswer<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = REFUSALS[constraintOf(error) ?? ''];
    if (refusal !== undefined) throw refusal();
    throw error;
  }
}
