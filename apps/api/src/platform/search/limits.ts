/** The bounds of one search (ADR-0016). One object, so that a test can tighten them. */
export const SEARCH_LIMITS = {
  /** Records of one kind that a search reads: the most recently changed of those that match. */
  candidatesPerKind: 2_000,
  /**
   * Records of one kind that one search reads at most, matching or not: the bound of its work when
   * the caller may open few of them, or the full match drops most.
   */
  candidatesReadPerKind: 10_000,
  /** Partial matches of one kind that are ranked to fill a short result. */
  partialCandidatesPerKind: 200,
  /** Records of one kind read at most for partial matches, on top of the full ones. */
  partialCandidatesReadPerKind: 1_000,
  perPersonPerMinute: 30,
  /** Searches of one tenant that run at the same moment, across every instance of the API. */
  perTenantAtOnce: 4,
  /**
   * The text of a record is matched in parts of this length, each far below the 1 MB PostgreSQL
   * allows a search vector. Past `indexedParts` of them the middle of the text is not searched.
   */
  indexedCharacters: 200_000,
  indexedParts: 10,
};
