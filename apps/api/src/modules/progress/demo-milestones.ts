/**
 * The demo tower's milestones: one already certified, two to come and the handover that the
 * countdown runs to. Invented dates, set from the clone day.
 */
import { addDays } from '@pm/progress';
import { milestone, milestoneActivity } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { DemoProgressContext } from './demo-seed.js';

export interface DemoMilestone {
  readonly code: string;
  readonly kind: 'contractual' | 'payment' | 'stage' | 'handover';
  readonly nameEn: string;
  readonly nameAr: string;
  /** Days from the clone day. */
  readonly day: number;
  readonly certified?: true;
  /** The date typed in as expected, in days from the clone day. */
  readonly forecastDay?: number;
  /** The packages whose progress drives the forecast. */
  readonly packages?: readonly string[];
}

export const DEMO_MILESTONES: readonly DemoMilestone[] = [
  {
    code: 'MS-01',
    kind: 'stage',
    nameEn: 'Substructure complete',
    nameAr: 'اكتمال أعمال الأساسات',
    day: -200,
    certified: true,
    packages: ['wp-substructure'],
  },
  {
    code: 'MS-02',
    kind: 'contractual',
    nameEn: 'Building weathertight',
    nameAr: 'إغلاق المبنى ضد العوامل الجوية',
    day: 60,
    forecastDay: 60,
  },
  {
    code: 'MS-03',
    kind: 'payment',
    nameEn: 'MEP first fix complete',
    nameAr: 'اكتمال التمديدات الأولية',
    day: 45,
    forecastDay: 58,
  },
  {
    code: 'TOC',
    kind: 'handover',
    nameEn: 'Taking-over certificate',
    nameAr: 'شهادة تسلّم الأعمال',
    day: 290,
  },
];

export async function seedDemoMilestones(
  tx: TenantTransaction,
  context: DemoProgressContext,
): Promise<void> {
  const { tenantId, projectId, today, contractor, consultant } = context;
  for (const item of DEMO_MILESTONES) {
    const plannedDate = addDays(today, item.day);
    const certification = item.certified
      ? { certifiedDate: plannedDate, certifiedBy: consultant.userId, certifiedAt: new Date() }
      : {};
    const [row] = await tx
      .insert(milestone)
      .values({
        tenantId,
        projectId,
        code: item.code,
        kind: item.kind,
        nameEn: item.nameEn,
        nameAr: item.nameAr,
        plannedDate,
        forecastDate: item.forecastDay === undefined ? null : addDays(today, item.forecastDay),
        createdBy: contractor.userId,
        ...certification,
      })
      .returning({ id: milestone.id });
    if (row === undefined) throw new Error('An inserted milestone returns its row.');
    for (const key of item.packages ?? []) {
      const wbsNodeId = context.nodeIdOf(key);
      await tx
        .insert(milestoneActivity)
        .values({ tenantId, projectId, milestoneId: row.id, wbsNodeId });
    }
  }
}
