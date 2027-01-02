/** What a draft store works out about marks and failures. Nothing here holds state. */
import type { MarkupAnnotation, MarkupDocument } from '@pm/contracts';
import { ApiError } from '../../../api/errors';
import type { SaveState } from './draft-store';

export const toDocument = (annotations: readonly MarkupAnnotation[]): MarkupDocument => ({
  schema: 1,
  annotations: [...annotations],
});

export const same = (a: readonly MarkupAnnotation[], b: readonly MarkupAnnotation[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The marks of `some` that `all` does not hold. */
export function missingFrom(all: readonly MarkupAnnotation[], some: readonly MarkupAnnotation[]) {
  const held = new Set(all.map((mark) => JSON.stringify(mark)));
  return some.filter((mark) => !held.has(JSON.stringify(mark)));
}

export function stateOf(error: unknown): SaveState {
  const status = error instanceof ApiError ? error.status : undefined;
  if (status === 401) return 'signedOut';
  if (status === 409 || status === 412 || status === 428) return 'conflict';
  if (status === 400 || status === 422) return 'refused';
  if (status === 403 || status === 404) return 'closed';
  return 'offline';
}
