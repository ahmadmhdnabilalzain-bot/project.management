/**
 * Which filed document a requirement is judged from. A document in force stays in force until a
 * newer one has passed the scan and, where the rule asks, been accepted: an unchecked or refused
 * file never reopens a gate, and never leaves an item in progress for ever. Pure.
 */
export interface FiledDocument {
  /** The scan of its file: still `checking`, `clean`, or `refused` (infected or rejected). */
  readonly file: 'checking' | 'clean' | 'refused';
  readonly accepted: boolean;
  readonly expiresOn: string | null;
}

export interface Governing<Document> {
  /** The newest document that counts as evidence, expired or not. */
  readonly inForce: Document | null;
  /** What the state is computed from. */
  readonly governing: Document | null;
}

/** `filed` is newest first. `asOf` is a UAE day, `YYYY-MM-DD`. */
export function governingDocument<Document extends FiledDocument>(
  filed: readonly Document[],
  needsAcceptance: boolean,
  asOf: string,
): Governing<Document> {
  const usable = filed.filter((one) => one.file !== 'refused');
  const inForce =
    usable.find((one) => one.file === 'clean' && (!needsAcceptance || one.accepted)) ?? null;
  // Once what was in force has expired, the newest filing says where the item stands.
  const valid = inForce !== null && (inForce.expiresOn === null || inForce.expiresOn >= asOf);
  return { inForce, governing: valid ? inForce : (usable[0] ?? null) };
}
