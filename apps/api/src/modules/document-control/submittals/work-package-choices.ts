import type {
  ListSubmittalWorkPackagesQuery,
  SubmittalWorkPackage,
  SubmittalWorkPackagePage,
} from '@pm/contracts';
import { and, asc, gt, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../../platform/database/database.js';
import { wbsNodes } from '../../../platform/database/schema/index.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { SubmittalCaller } from './submittal.model.js';
import { parentsOf } from './work-package-parents.js';
import { literally, namableWorkPackages } from './work-package-rule.js';

/**
 * Tree order: a parent directly followed by its children. The path as text does not give it, as
 * `-` and `.` sort before `/`, so `ST-2` would come between `ST` and `ST/SL-1`. A space sorts
 * before every character of a code. Paths are unique among the live nodes of a project, so this
 * alone is a stable order.
 */
const TREE_ORDER = sql`replace(${wbsNodes.path}, '/', ' ') collate "C"`;
const treeOrderOf = (path: string) => path.replaceAll('/', ' ');

const WORK_PACKAGE_CURSOR: CursorList<{ readonly path: string }> = {
  name: 'submittal-work-packages',
  sort: 'tree',
  position: z.strictObject({ path: z.string() }),
};

export class WorkPackageChoices {
  constructor(
    private readonly database: Database,
    private readonly cursors: CursorSigner,
  ) {}

  async list(
    caller: SubmittalCaller,
    projectId: string,
    { q, limit, cursor }: ListSubmittalWorkPackagesQuery,
  ): Promise<SubmittalWorkPackagePage> {
    const scope = { tenantId: caller.tenantId, filters: { projectId, q } };
    const after =
      cursor === undefined
        ? undefined
        : this.cursors.decode(WORK_PACKAGE_CURSOR, scope, cursor).path;
    const { rows, parents } = await this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      async (tx) => {
        const rows = await tx
          .select({
            id: wbsNodes.id,
            code: wbsNodes.code,
            nameEn: wbsNodes.nameEn,
            nameAr: wbsNodes.nameAr,
            path: wbsNodes.path,
          })
          .from(wbsNodes)
          .where(
            and(
              namableWorkPackages(projectId),
              after === undefined ? undefined : gt(TREE_ORDER, treeOrderOf(after)),
              q === undefined
                ? undefined
                : or(
                    ilike(wbsNodes.code, literally(q)),
                    ilike(wbsNodes.nameEn, literally(q)),
                    ilike(wbsNodes.nameAr, literally(q)),
                    // The path without the project's own code, which every node has.
                    ilike(sql`regexp_replace(${wbsNodes.path}, '^/[^/]+/', '')`, literally(q)),
                  ),
            ),
          )
          .orderBy(asc(TREE_ORDER))
          .limit(limit + 1);
        const shown = rows.slice(0, limit).map((row) => row.id);
        return { rows, parents: await parentsOf(tx, shown) };
      },
    );
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    const data: SubmittalWorkPackage[] = rows
      .slice(0, limit)
      .map(({ path: _order, ...item }) => ({
        ...item,
        parents: [...(parents.get(item.id) ?? [])],
      }));
    const nextCursor =
      last === undefined
        ? null
        : this.cursors.encode(WORK_PACKAGE_CURSOR, scope, { path: last.path });
    return { data, page: { limit, nextCursor } };
  }
}
