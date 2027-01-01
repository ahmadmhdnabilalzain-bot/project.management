import { describe, expect, it } from 'vitest';
import {
  CHAT_PARTY_NOT_REACHABLE,
  canStartConversation,
  chatSideOf,
  type ChatParty,
} from './chat-reach.js';
import { PARTY_TYPE_CLASSES } from './party-narrowing.js';

const ALL_TYPES = Object.keys(PARTY_TYPE_CLASSES);

/** The owner's rule (L-055 j) written out, so that the code cannot define its own expectation. */
const CLIENT = ['developer'];
const CONSULTANTS = [
  'pmc',
  'cost_consultant',
  'lead_consultant',
  'mep_consultant',
  'design_subconsultant',
  'supervision_consultant',
];

const party = (partyTypeId: string | undefined, more: Partial<ChatParty> = {}): ChatParty => ({
  partyTypeId,
  participantStatus: 'active',
  accessMode: 'user',
  ...more,
});

describe('chatSideOf', () => {
  it.each(ALL_TYPES)('puts %s on the side the owner named', (type) => {
    const expected = CLIENT.includes(type)
      ? 'client'
      : CONSULTANTS.includes(type)
        ? 'consultant'
        : 'other';

    expect(chatSideOf(type)).toBe(expected);
  });

  it('knows no side for a type outside the catalogue', () => {
    expect(chatSideOf('investor_club')).toBeUndefined();
    expect(chatSideOf(undefined)).toBeUndefined();
    expect(chatSideOf('toString')).toBeUndefined();
  });
});

describe('canStartConversation', () => {
  const pairs = ALL_TYPES.flatMap((from) => ALL_TYPES.map((to) => [from, to] as const));

  it.each(pairs)('from %s to %s', (from, to) => {
    const allowed = !CLIENT.includes(to) || CLIENT.includes(from) || CONSULTANTS.includes(from);

    expect(canStartConversation(party(from), [party(to)])).toEqual(
      allowed ? { allowed: true } : { allowed: false, code: CHAT_PARTY_NOT_REACHABLE },
    );
  });

  it('refuses the whole group when one recipient may not be reached', () => {
    const decision = canStartConversation(party('main_contractor'), [
      party('lead_consultant'),
      party('developer'),
    ]);

    expect(decision.allowed).toBe(false);
  });

  it.each([
    ['no recipient', party('developer'), []],
    ['an unknown initiator', party(undefined), [party('main_contractor')]],
    ['an unknown recipient', party('developer'), [party('something_new')]],
    [
      'a suspended initiator',
      party('developer', { participantStatus: 'suspended' }),
      [party('main_contractor')],
    ],
    [
      'a removed recipient',
      party('developer'),
      [party('main_contractor', { participantStatus: 'removed' })],
    ],
    [
      'an invited recipient',
      party('developer'),
      [party('main_contractor', { participantStatus: 'invited' })],
    ],
    [
      'a record-only recipient',
      party('developer'),
      [party('testing_lab', { accessMode: 'record_only' })],
    ],
  ] as const)('fails closed for %s', (_name, initiator, recipients) => {
    expect(canStartConversation(initiator, [...recipients])).toEqual({
      allowed: false,
      code: CHAT_PARTY_NOT_REACHABLE,
    });
  });
});
