import { CANONICAL_COPY_FAILURE_CODES, type CanonicalCopyFailureCode } from '@pm/contracts';

const known = new Set<string>(CANONICAL_COPY_FAILURE_CODES);
const isKnown = (code: string): code is CanonicalCopyFailureCode => known.has(code);

/**
 * The message for a file whose copy could not be made, in the `errors` namespace. A newer server
 * may send a code this build does not know: the general words, never the code itself.
 */
export function copyFailureTextKey(code: string): `copy.${CanonicalCopyFailureCode}` {
  return `copy.${isKnown(code) ? code : 'FAILED'}`;
}
