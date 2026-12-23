/**
 * What a hand-over does that a host would not guess from the counts. The receiver holds the records;
 * actions a module reserves for the company that made a record do not move with them.
 */
import type { RemovalPreview } from '../participant-removal.contract.js';

type Notice = RemovalPreview['notices'][number];

const EVERYTHING_MOVES: Notice = {
  code: 'EVERYTHING_MOVES',
  message:
    'The company you choose receives every record listed, including drafts that were not sent yet, and can read them.',
};

const BY_RECORD_TYPE: readonly (Notice & { readonly types: readonly string[] })[] = [
  {
    code: 'DRAWINGS_NOT_MANAGED',
    types: ['drawing_revision'],
    message:
      'The receiving company can open these drawings but cannot add revisions, publish or issue them, and companies that join later will not be given them.',
  },
  {
    code: 'SUBMITTALS_READ_ONLY',
    types: ['submittal', 'submittal_revision'],
    message:
      'The receiving company can read these submittals but cannot change, send or resubmit them.',
  },
];

export function noticesFor(recordTypes: readonly string[]): Notice[] {
  if (recordTypes.length === 0) return [];
  const specific = BY_RECORD_TYPE.filter(({ types }) =>
    types.some((type) => recordTypes.includes(type)),
  ).map(({ code, message }) => ({ code, message }));
  return [EVERYTHING_MOVES, ...specific];
}
