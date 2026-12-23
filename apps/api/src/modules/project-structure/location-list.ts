import type { ListLocationsQuery, LocationPage } from '@pm/contracts';
import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../platform/database/database.js';
import { locationNodes } from '../../platform/database/schema/index.js';
import type { CursorList, CursorSigner } from '../../platform/http/cursor/signed-cursor.js';

/**
 * Tree order: a parent directly followed by its children. The path as text does not give it, as
 * `-` and `.` sort before `/`; a space sorts before every character of a code.
 */
const TREE_ORDER = sql`replace(${locationNodes.path}, '/', ' ') collate "C"`;
const treeOrderOf = (path: string) => path.replaceAll('/', ' ');

const CURSOR: CursorList<{ readonly path: string }> = {
  name: 'project-locations',
  sort: 'tree',
  position: z.strictObject({ path: z.string() }),
};

/** The live locations of one project. Who may ask is the route's rule. */
export class LocationList {
  constructor(
    private readonly database: Database,
    private readonly cursors: CursorSigner,
  ) {}

  async list(
    tenantId: string,
    projectId: string,
    { limit, cursor }: ListLocationsQuery,
  ): Promise<LocationPage> {
    const scope = { tenantId, filters: { projectId } };
    const after =
      cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor).path;
    const rows = await this.database.withScope({ tenantId, projectId }, (tx) =>
      tx
        .select({
          id: locationNodes.id,
          code: locationNodes.code,
          nameEn: locationNodes.nameEn,
          nameAr: locationNodes.nameAr,
          parentId: locationNodes.parentId,
          path: locationNodes.path,
        })
        .from(locationNodes)
        .where(
          and(
            eq(locationNodes.projectId, projectId),
            isNull(locationNodes.deletedAt),
            after === undefined ? undefined : gt(TREE_ORDER, treeOrderOf(after)),
          ),
        )
        .orderBy(asc(TREE_ORDER))
        .limit(limit + 1),
    );
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    return {
      data: rows.slice(0, limit).map(({ path, ...node }) => ({
        ...node,
        level: path.split('/').length - 1,
      })),
      page: {
        limit,
        nextCursor:
          last === undefined ? null : this.cursors.encode(CURSOR, scope, { path: last.path }),
      },
    };
  }
}
