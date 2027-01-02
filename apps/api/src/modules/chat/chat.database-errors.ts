/** The database holds every membership rule (ADR-0005 Amendment 10): its refusals, in words. */
import { PROBLEM_CODES } from '@pm/contracts';
import { constraintOf, isUniqueViolation } from '../../platform/database/pg-errors.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { chatForbidden, conversationReadOnly, partyNotReachable } from './chat.errors.js';

const REFUSALS: Readonly<Record<string, () => DomainError>> = {
  chat_member_not_admin: chatForbidden,
  chat_member_not_yours: chatForbidden,
  chat_party_not_reachable: partyNotReachable,
  chat_channel_no_consultant: conversationReadOnly,
  chat_member_last_admin: () =>
    new DomainError(
      PROBLEM_CODES.chatLastAdministrator,
      409,
      'Name another administrator of this channel first.',
    ),
};

const changedMeanwhile = () =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'The conversation changed. Try again.');

/** Runs chat work, turning a rule the database refused into its answer. */
export async function asChatAnswer<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    // Two people added the same person in the same moment.
    // One row for each seat of a person, and one of them present.
    const added = ['chat_member_pk', 'chat_member_present_uq'];
    if (added.some((name) => isUniqueViolation(error, name))) throw changedMeanwhile();
    const refusal = REFUSALS[constraintOf(error) ?? ''];
    if (refusal !== undefined) throw refusal();
    throw error;
  }
}
