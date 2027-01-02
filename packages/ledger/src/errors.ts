/** One fault of an entry or a chart, with where it is. */
export interface Problem {
  readonly code: string;
  /** Position of the line in the entry, from 0. */
  readonly line?: number;
  readonly account?: string;
}

/** A refusal. `code` says why; `problems` lists each fault when there can be several. */
export class LedgerError extends Error {
  constructor(
    readonly code: string,
    readonly problems: readonly Problem[] = [],
  ) {
    const detail = problems.map((p) => `${p.code}${p.line === undefined ? '' : `@${p.line}`}`);
    super(detail.length > 0 ? `${code}: ${detail.join(', ')}` : code);
    this.name = 'LedgerError';
  }
}
