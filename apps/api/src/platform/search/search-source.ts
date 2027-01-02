import type { SearchKind } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { SQL, SQLWrapper } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** Who searches, and where. The principal comes from the server's session only. */
export interface SearchViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

/** Whether some row of a record holds a word: `storedWords` or `childWords`. */
export type SearchPart = (word: SQL) => SQL;

export interface SearchMatch {
  /** A source's prefilter: whether a record's stored words may answer the query, or its reference. */
  (reference: SQLWrapper, ...parts: SearchPart[]): SQL;
  /** Which of the query's words a stored `search_words` column holds, as a comparable value. */
  readonly wordsHeld: (column: SQLWrapper) => SQL;
  /** Whether a stored `search_words` column answers the whole query by itself. */
  readonly answers: (column: SQLWrapper) => SQL;
}

/** One record as the caller reads it. Nothing they may not read is in any field. */
export interface SearchRecord {
  readonly id: string;
  /** The number people quote. Named apart from `ref`, which only numbering writes. */
  readonly reference: string | null;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  /** The other words the caller reads on this record. */
  readonly body: readonly (string | null)[];
  readonly updatedAt: Date;
}

/**
 * What the prefilter found of one kind. It is read in pieces: how far depends on how many of the
 * records the caller reads turn out to match.
 */
export interface SearchCandidates {
  /** Newest change first. */
  readonly ids: readonly string[];
  /**
   * The records among `ids` that the caller **may open**, decided by the same rules as the module's
   * own register, with only the words they read. Runs in the caller's transaction.
   */
  readonly read: (ids: readonly string[]) => Promise<readonly SearchRecord[]>;
}

export const NO_CANDIDATES: SearchCandidates = { ids: [], read: () => Promise.resolve([]) };

/**
 * How one kind of record is searched. The module that owns the records registers it, so the module
 * that decides who opens a record also decides who finds it.
 */
export interface SearchSource {
  readonly kind: SearchKind;
  /** The type a module switch is asked about. */
  readonly recordType: string;
  /** Runs in the caller's transaction, under row-level security. */
  readonly find: (
    tx: TenantTransaction,
    viewer: SearchViewer,
    match: SearchMatch,
  ) => Promise<SearchCandidates>;
}
