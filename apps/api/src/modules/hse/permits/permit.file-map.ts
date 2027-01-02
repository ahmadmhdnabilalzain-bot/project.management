import type { EditPermit, PtwFileRole } from '@pm/contracts';
import { referenceInvalid } from './permit.errors.js';

/** The file map after an edit: each file named is one of the permit's own that passed its scan. */
export function filesAfter(
  current: Readonly<Record<string, string>>,
  patch: NonNullable<EditPermit['files']>,
  available: ReadonlySet<string>,
): Record<string, string> {
  const next = new Map(Object.entries(current));
  for (const [role, id] of Object.entries(patch) as [PtwFileRole, string | null | undefined][]) {
    if (id === undefined) continue;
    if (id === null) {
      next.delete(role);
      continue;
    }
    if (!available.has(id)) throw referenceInvalid(`files.${role}`);
    next.set(role, id);
  }
  return Object.fromEntries(next);
}
