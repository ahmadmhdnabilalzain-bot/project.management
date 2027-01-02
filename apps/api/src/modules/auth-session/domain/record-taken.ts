import { z } from 'zod';

const idSchema = z.uuid();

/** Path parameters that say where the caller is, not which record was read. */
const SCOPE_PARAMETERS: ReadonlySet<string> = new Set(['projectId', 'organisationId']);

/**
 * The record of a read, from the last record id of the route. It comes from the route parameters
 * only, never from the body or the query. The type says what the id is: `attachmentId` is an
 * `attachment`, and a `revisionId` is a revision of the permission's resource (`drawing_revision`).
 */
export function recordTaken(
  params: unknown,
  permission: string,
): { type: string; id: string } | undefined {
  const last = Object.entries((params ?? {}) as Record<string, unknown>)
    .filter(([name, value]) => !SCOPE_PARAMETERS.has(name) && idSchema.safeParse(value).success)
    .at(-1);
  if (last === undefined) return undefined;
  const [name, id] = last as [string, string];
  const kind = name
    .replace(/Id$/, '')
    .replaceAll(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase();
  const [resource] = permission.split(':');
  return { type: kind === 'revision' ? `${resource}_revision` : kind, id };
}
