/** The caller and a person as the reach rule of `@pm/policy` sees them (L-055 j). */
import type { ChatPerson } from '@pm/contracts';
import type { ChatParty } from '@pm/policy';
import type { ChatViewer } from './chat.model.js';

export const callerParty = ({ principal }: ChatViewer): ChatParty => ({
  partyTypeId: principal.partyTypeId ?? '',
  participantStatus: principal.suspended === true ? 'suspended' : 'active',
  accessMode: 'user',
});

export const partyOf = (person: ChatPerson): ChatParty => ({
  partyTypeId: person.partyType,
  participantStatus: 'active',
  accessMode: 'user',
});
