import type { BriefSectionSource, BriefViewer } from '../../platform/briefs/brief-sections.js';
import { civilDate, daysBetween, dubaiDateOf } from '../../platform/calendar/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { BlockerAccess } from './blocker.access.js';
import type { BlockerRepository } from './blocker.repository.js';
import type { BlockerVisibility } from './blocker.visibility.js';

/** "Delays by cause" and "current issues", each as the register would show them to the viewer. */
export function blockerBriefSections(
  database: Pick<Database, 'withScope'>,
  repository: BlockerRepository,
): [BriefSectionSource<'delays_by_cause'>, BriefSectionSource<'current_issues'>] {
  const access = new BlockerAccess(repository);
  const inRegister = <T>(
    viewer: BriefViewer,
    read: (tx: TenantTransaction, visibility: BlockerVisibility) => Promise<T>,
  ): Promise<T> =>
    database.withScope(
      { tenantId: viewer.principal.tenantId, projectId: viewer.projectId },
      async (tx) => read(tx, (await access.authorise(tx, viewer)).visibility),
    );

  return [
    {
      id: 'delays_by_cause',
      permission: 'blocker:view',
      read: (viewer, { now }) =>
        inRegister(viewer, async (tx, visibility) => {
          const causes = await repository.openByCause(
            tx,
            viewer.projectId,
            visibility,
            dubaiDateOf(now),
          );
          return causes.length === 0 ? null : { causes };
        }),
    },
    {
      id: 'current_issues',
      permission: 'blocker:view',
      read: (viewer, { now, topN }) =>
        inRegister(viewer, async (tx, visibility) => {
          const { total, rows } = await repository.worstOpen(
            tx,
            viewer.projectId,
            visibility,
            topN,
          );
          if (total === 0) return null;
          const companies = await repository.companies(tx, viewer.projectId);
          const named = (id: string) => {
            const company = companies.find((one) => one.organisationId === id);
            if (company === undefined) throw new Error(`No company ${id} on the project.`);
            return { nameEn: company.nameEn, nameAr: company.nameAr };
          };
          const today = dubaiDateOf(now);
          return {
            totalOpen: total,
            items: rows.map(({ blockedOrgId, blockingOrgId, ...row }) => ({
              ...row,
              blockedOrg: named(blockedOrgId),
              blockingOrg: named(blockingOrgId),
              daysLate: Math.max(0, daysBetween(civilDate(row.neededBy), today)),
            })),
          };
        }),
    },
  ];
}
