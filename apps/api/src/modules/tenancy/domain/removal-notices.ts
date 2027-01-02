/**
 * What a hand-over does that a host would not guess from the counts. The receiver takes the place of
 * the company on its drawings, submittals and requests; what stays behind is said here.
 */
import type { RemovalPreview } from '../participant-removal.contract.js';

type Notice = RemovalPreview['notices'][number];

const EVERYTHING_MOVES: Notice = {
  code: 'EVERYTHING_MOVES',
  message:
    'The company you choose receives every record listed, including drafts that were not sent yet. On drawings, submittals and requests for information it takes the place of this company: it can revise, send, publish and close them, and companies that join later are given them. Who wrote each one stays on record.',
};

const BY_RECORD_TYPE: readonly (Notice & { readonly types: readonly string[] })[] = [
  {
    code: 'RFIS_LIMITS',
    types: ['rfi', 'rfi_answer'],
    message:
      'An answer stays in the name of the company that gave it, and companies that join later will not be given the answers of a company that has left. A question the receiving company was itself asked stays in the name of the company that asked: it can answer it and nobody can close it. A receiving company that was not part of a question cannot open the files of its answer.',
  },
  {
    code: 'CLAIMS_WITHOUT_AMOUNT',
    types: ['payment_claim'],
    message:
      "A payment claim goes to the receiving company only if that company is a party of the claim's contract. Otherwise it stays with the record of this company and no other company takes it over; each receiver shows how many would stay. A claim that is received can be read, but not acted on, its amount is not shown, and companies that join later will not be given them.",
  },
];

/** Work that still points at the company after it has left. */
export interface LeftBehind {
  /** Records sent by others whose approval names the company for a later step. */
  readonly namedLater: number;
  /** Blockers the company holds or raised that are not closed. */
  readonly openBlockers: number;
  /** Requests for information addressed to the company and not answered. */
  readonly rfisAwaitingAnswer: number;
  /** Inspection requests the company sent that have no final result. */
  readonly openInspections: number;
}

export function noticesFor(recordTypes: readonly string[], left: LeftBehind): Notice[] {
  const specific = BY_RECORD_TYPE.filter(({ types }) =>
    types.some((type) => recordTypes.includes(type)),
  ).map(({ code, message }) => ({ code, message }));
  const notices = recordTypes.length === 0 ? [] : [EVERYTHING_MOVES, ...specific];
  if (left.namedLater > 0) {
    notices.push({
      code: 'NAMED_AS_LATER_REVIEWER',
      message: `This company is named to review a later step of ${left.namedLater} submitted record(s). It cannot take that step once removed: the company that submitted each one has to recall it and send it again.`,
    });
  }
  if (left.openBlockers > 0) {
    notices.push({
      code: 'OPEN_BLOCKERS',
      message: `This company holds or raised ${left.openBlockers} open blocker(s). Reassign the open ones in the blockers register; a resolved one only waits to be closed.`,
    });
  }
  if (left.rfisAwaitingAnswer > 0) {
    notices.push({
      code: 'RFIS_AWAITING_ANSWER',
      message: `${left.rfisAwaitingAnswer} request(s) for information wait for an answer from this company. Each goes back to the company that asked, to be sent to another one.`,
    });
  }
  if (left.openInspections > 0) {
    notices.push({
      code: 'OPEN_INSPECTIONS',
      message: `This company has ${left.openInspections} inspection request(s) without a final result. They stay with it: the reviewer can still decide one that was sent, one that was returned cannot go on, and nobody can change or send them again.`,
    });
  }
  return notices;
}
