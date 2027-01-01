import type { SearchKind } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { SQL, SQLWrapper } from 'drizzle-orm';
import type { TenantTransaction } from '../database/tenant-transaction.js';

/** Who searches, and where. The principal comes from the server's session only. */
export interface SearchViewer {
  readonly principal: Principal;
  readonly projectId: string;
}

/**
 * The SQL condition "these columns match the query", for a source's prefilter. It may let more
 * through than the caller reads: {@link SearchSource.find} returns what the caller reads, and only
 * that text is matched again.
 */
export type SearchMatch = (
  reference: SQLWrapper,
  ...columns: readonly (SQLWrapper | undefined)[]
) => SQL;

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
 * How one kind of record is searched. The module that owns the records registers it, so the module
 * that decides who opens a record also decides who finds it.
 */
export interface SearchSource {
  readonly kind: SearchKind;
  /** The type a module switch is asked about. */
  readonly recordType: string;
  /**
   * The records the prefilter finds **and the caller may open**, decided by the same rules as the
   * module's own register. Runs in the caller's transaction, under row-level security.
   */
  readonly find: (
    tx: TenantTransaction,
    viewer: SearchViewer,
    match: SearchMatch,
  ) => Promise<readonly SearchRecord[]>;
}
