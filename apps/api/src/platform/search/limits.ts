/** The bounds of one search (ADR-0016). One object, so that a test can tighten them. */
export const SEARCH_LIMITS = {
  /** Records of one kind that a search reads: the most recently changed of those that match. */
  candidatesPerKind: 2_000,
  perPersonPerMinute: 30,
  /** Searches of one tenant that run at the same moment, across every instance of the API. */
  perTenantAtOnce: 4,
  /** PostgreSQL refuses a tsvector of 1 MB; this keeps far below it. */
  indexedCharacters: 200_000,
};
