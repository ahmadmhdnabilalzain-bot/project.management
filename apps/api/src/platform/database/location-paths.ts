import { and, eq, inArray, isNull } from 'drizzle-orm';
import { locationNodes } from './schema/index.js';
import type { TenantTransaction } from './tenant-transaction.js';

/** Current path of each live location of the project among `ids`; the others are absent. */
export async function findLocationPaths(
  tx: TenantTransaction,
  projectId: string,
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: locationNodes.id, path: locationNodes.path })
    .from(locationNodes)
    .where(
      and(
        eq(locationNodes.projectId, projectId),
        inArray(locationNodes.id, [...ids]),
        isNull(locationNodes.deletedAt),
      ),
    );
  return new Map(rows.map((row) => [row.id, row.path]));
}
