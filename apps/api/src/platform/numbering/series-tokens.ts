import type { PatternPart, ValueToken } from './number-pattern.js';

/**
 * The codes the records of each series can supply when they are numbered. A pattern may print only
 * these, besides `{PROJ}`, `{YY}` and `{YYYY}`: any other code would stop new records from being created.
 * A series that is not listed supplies none. A module that adds a series adds it here (a test keeps
 * the two equal), and one that starts to pass a code adds that code.
 */
export const SERIES_TOKENS: Readonly<Record<string, readonly ValueToken[]>> = {
  WIR: [],
  MIR: [],
  NCR: [],
  CAPA: [],
  SNAG: [],
  ARQ: [],
  DWG: ['ORG', 'DISC', 'TYPE', 'ZONE', 'LEVEL'],
  SUB: ['ORG', 'DISC', 'TYPE', 'ZONE', 'LEVEL'],
  RFI: ['ORG', 'DISC'],
  TMT: ['ORG'],
  LTR: ['ORG'],
  EI: ['ORG'],
  AI: ['ORG'],
  MEMO: ['ORG'],
  PRM: [],
  PIN: [],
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
