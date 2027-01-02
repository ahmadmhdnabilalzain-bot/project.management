/**
 * Who may start a conversation with whom (owner decision L-055 j, RULINGS section 8, ADR-0020
 * Amendment 1): only a consultant, or the client side itself, may start a conversation that
 * includes a user of the client side, or add one to a group. The client side may write to anyone,
 * and every other pair is free. A reply is not a start: membership decides it.
 *
 * The database enforces the same rule with a trigger on `chat_member`. The lists below are its
 * source: `chat-membership.integration.test.ts` compares the two for every pair of party types.
 */
import { PARTY_TYPE_CLASSES } from './party-narrowing.js';

export const CHAT_PARTY_NOT_REACHABLE = 'CHAT_PARTY_NOT_REACHABLE';

/** The owner, investor or developer. A host on the client side holds this type too. */
export const CHAT_CLIENT_PARTY_TYPES = ['developer'] as const;

/** PMC and cost consultant (PQS) are consultants here, although their party class is developer. */
export const CHAT_CONSULTANT_PARTY_TYPES = [
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
] as const;

export type ChatSide = 'client' | 'consultant' | 'other';

export interface ChatParty {
  /** The participant's party type. Unknown or missing refuses. */
  readonly partyTypeId: string | undefined;
  readonly participantStatus: string;
  readonly accessMode: string;
}

export type ChatStartDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: typeof CHAT_PARTY_NOT_REACHABLE };

const isListed = (list: readonly string[], value: string): boolean => list.includes(value);

export function chatSideOf(partyTypeId: string | undefined): ChatSide | undefined {
  if (partyTypeId === undefined || !Object.hasOwn(PARTY_TYPE_CLASSES, partyTypeId)) {
    return undefined;
  }
  if (isListed(CHAT_CLIENT_PARTY_TYPES, partyTypeId)) return 'client';
  return isListed(CHAT_CONSULTANT_PARTY_TYPES, partyTypeId) ? 'consultant' : 'other';
}

const takesPart = (party: ChatParty): boolean =>
  party.participantStatus === 'active' && party.accessMode === 'user';

const reaches = (from: ChatSide, to: ChatParty): boolean => {
  const side = chatSideOf(to.partyTypeId);
  return takesPart(to) && side !== undefined && (side !== 'client' || from !== 'other');
};

/**
 * Decides a new conversation, and equally an addition to one: `initiator` is the person who
 * starts or adds, `recipients` are the people they bring in (never themselves).
 */
export function canStartConversation(
  initiator: ChatParty,
  recipients: readonly ChatParty[],
): ChatStartDecision {
  const side = chatSideOf(initiator.partyTypeId);
  const allowed =
    side !== undefined &&
    takesPart(initiator) &&
    recipients.length > 0 &&
    recipients.every((recipient) => reaches(side, recipient));
  return allowed ? { allowed: true } : { allowed: false, code: CHAT_PARTY_NOT_REACHABLE };
}

/**
 * Whether a text that these companies read may hold an amount (L-062): not where a contractor and
 * somebody of the client side or a consultant both read. Inside one company, among contractors and
 * between the client and its consultants it may. A type that is not listed, or no reader known,
 * refuses.
 */
export function chatReadersMayBeToldAmounts(
  partyTypeIds: readonly (string | undefined)[],
): boolean {
  const sides = new Set(partyTypeIds.map(chatSideOf));
  if (sides.size === 0 || sides.has(undefined)) return false;
  return !(sides.has('other') && (sides.has('client') || sides.has('consultant')));
}
