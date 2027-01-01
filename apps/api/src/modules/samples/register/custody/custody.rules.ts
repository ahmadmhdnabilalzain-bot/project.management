import { CUSTODY_ENDING_KINDS, type CustodyEventKind } from '@pm/contracts';

/** Used up, thrown away or lost: the log is closed (design material samples 3.4). */
export const isGone = ({
  custodyState,
}: {
  readonly custodyState: CustodyEventKind | null;
}): boolean => custodyState !== null && CUSTODY_ENDING_KINDS.includes(custodyState);
