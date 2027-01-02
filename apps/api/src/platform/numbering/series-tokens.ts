import type { PatternPart, ValueToken } from './number-pattern.js';

/**
 * The codes a caller passes when it numbers a record of each series. A pattern may print only these,
 * besides `{PROJ}`, `{YY}` and `{YYYY}`: any other code would stop new records from being created.
 * A series that is not listed supplies none, and so does one that no code numbers yet. A module that
 * adds a series adds it here (a test keeps the two equal), and one that starts to pass a code adds
 * that code (a test creates a record through its route with a pattern that prints the list).
 */
export const SERIES_TOKENS: Readonly<Record<string, readonly ValueToken[]>> = {
  WIR: [],
  MIR: [],
  NCR: [],
  CAPA: [],
  SNAG: [],
  ARQ: [],
  BLK: [],
  CTR: [],
  DWG: ['ORG', 'DISC', 'TYPE'],
  SUB: ['ORG', 'DISC', 'TYPE'],
  RFI: [],
  TMT: [],
  LTR: [],
  EI: [],
  AI: [],
  MEMO: [],
  PRM: [],
  PIN: [],
  TBT: [],
  IND: [],
  OBS: [],
  VAR: [],
};

/** Supplied by the database for every series. */
const ALWAYS: readonly ValueToken[] = ['PROJ', 'YY', 'YYYY'];

/** The codes a pattern prints that the records of the series cannot supply. */
export function unsuppliedTokens(series: string, parts: readonly PatternPart[]): ValueToken[] {
  const supplied = [...ALWAYS, ...(SERIES_TOKENS[series] ?? [])];
  return parts.flatMap((part) =>
    part.kind === 'value' && !supplied.includes(part.token) ? [part.token] : [],
  );
}
