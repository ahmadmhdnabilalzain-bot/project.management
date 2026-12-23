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

/**
 * The same for several projects in one query: paths by project, then node id. A node named under a
 * project it does not belong to stays absent from that project's map.
 */
export async function findLocationPathsByProject(
  tx: TenantTransaction,
  projectIds: readonly string[],
  ids: readonly string[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const byProject = new Map<string, Map<string, string>>();
  if (projectIds.length === 0 || ids.length === 0) return byProject;
  const rows = await tx
    .select({ id: locationNodes.id, projectId: locationNodes.projectId, path: locationNodes.path })
    .from(locationNodes)
    .where(
      and(
        inArray(locationNodes.projectId, [...projectIds]),
        inArray(locationNodes.id, [...ids]),
        isNull(locationNodes.deletedAt),
      ),
    );
  for (const { id, projectId, path } of rows) {
    const paths = byProject.get(projectId) ?? new Map<string, string>();
    byProject.set(projectId, paths.set(id, path));
  }
  return byProject;
}
