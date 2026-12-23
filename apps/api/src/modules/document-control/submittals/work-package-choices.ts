import type {
  ListSubmittalWorkPackagesQuery,
  SubmittalWorkPackage,
  SubmittalWorkPackagePage,
} from '@pm/contracts';
import { and, asc, gt, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../../platform/database/database.js';
import { wbsNodes } from '../../../platform/database/schema/index.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { SubmittalCaller } from './submittal.model.js';
import { literally, namableWorkPackages } from './work-package-rule.js';

/** A path is unique among the live nodes of a project, so it alone gives a stable tree order. */
const WORK_PACKAGE_CURSOR: CursorList<{ readonly path: string }> = {
  name: 'submittal-work-packages',
  sort: 'path',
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
    const rows = await this.database.withScope(
      { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId },
      (tx) =>
        tx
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
              after === undefined ? undefined : gt(wbsNodes.path, after),
              q === undefined
                ? undefined
                : or(
                    ilike(wbsNodes.code, literally(q)),
                    ilike(wbsNodes.nameEn, literally(q)),
                    ilike(wbsNodes.nameAr, literally(q)),
                  ),
            ),
          )
          .orderBy(asc(wbsNodes.path))
          .limit(limit + 1),
    );
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    const data: SubmittalWorkPackage[] = rows
      .slice(0, limit)
      .map(({ path: _order, ...item }) => item);
    const nextCursor =
      last === undefined
        ? null
        : this.cursors.encode(WORK_PACKAGE_CURSOR, scope, { path: last.path });
    return { data, page: { limit, nextCursor } };
  }
}
