import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { addDays, buildTree, computeEffectiveWeights } from '@pm/progress';
import {
  baselineProgramme,
  plannedCurveOverride,
  progressWeight,
  progressWeightSet,
  wbsProgressConfig,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { lockBaseline } from './baseline-lock.js';
import { seedDemoMilestones } from './demo-milestones.js';
import type { ProgressRepository } from './progress.repository.js';
import { rebuildLeaf } from './series/series-build.js';
import { SeriesRepository } from './series/series.repository.js';

/** The work packages of the demo tower: `docs/design/demo-seed/01-project.yaml`, checked by test. */
export const DEMO_PACKAGES = [
  pack('wp-substructure', 10, 100, 100, 'gc-ironbark', 'civil'),
  pack('wp-superstructure', 25, 100, 92, 'gc-ironbark', 'civil'),
  pack('wp-facade', 15, 55, 45, 'gc-ironbark', 'architectural'),
  pack('wp-blockwork', 10, 65, 60, 'gc-ironbark', 'architectural'),
  pack('wp-mep-first-fix', 15, 58, 52, 'mep-palmcool', 'mechanical'),
  pack('wp-ceilings', 8, 25, 12, 'dom-meadowlark-ceilings', 'architectural'),
  pack('wp-security-elv', 4, 10, 0, 'nsc-sentinel-vision', 'electrical'),
  pack('wp-finishes', 10, 0, 0, 'gc-ironbark', 'architectural'),
  pack('wp-external', 3, 0, 0, 'gc-ironbark', 'civil'),
] as const;

/** Project start and handover in days from the clone day, as the same file states them. */
export const DEMO_START_DAY = -380;
export const DEMO_HANDOVER_DAY = 290;

function pack(
  key: string,
  weightPct: number,
  plannedPct: number,
  actualPct: number,
  company: string,
  discipline: string,
) {
  return { key, weightPct, plannedPct, actualPct, company, discipline };
}

export interface DemoActor {
  readonly userId: string;
  readonly orgId: string;
}

/** What the loader (M01-2a) has already created and hands over. */
export interface DemoProgressContext {
  readonly tenantId: string;
  readonly projectId: string;
  /** The clone day, `YYYY-MM-DD` in Asia/Dubai. */
  readonly today: string;
  readonly rootNodeId: string;
  readonly locationNodeId: string;
  readonly nodeIdOf: (packageKey: string) => string;
  readonly organisationIdOf: (companyKey: string) => string;
  readonly contractor: DemoActor;
  readonly consultant: DemoActor;
}

const PPM_PER_PCT = 10_000;
const BP_PER_PCT = 100;

/**
 * Writes the demo progress: configuration, the active weight set, the locked baseline with its
 * planned curves, and one certified claim per started package. Runs in the demo project's
 * `withScope` transaction on a PROVISIONING connection: the runtime role `pm_app` may not write
 * configuration, weights or a baseline. A project that already has a weight set is left as it is.
 */
export async function seedDemoProgress(
  tx: TenantTransaction,
  repository: ProgressRepository,
  context: DemoProgressContext,
): Promise<void> {
  const { tenantId, projectId } = context;
  const [seeded] = await tx
    .select({ id: progressWeightSet.id })
    .from(progressWeightSet)
    .where(
      // The tenant filter is explicit: a provisioning login may not be bound by row level security.
      and(eq(progressWeightSet.tenantId, tenantId), eq(progressWeightSet.projectId, projectId)),
    )
    .limit(1);
  if (seeded !== undefined) return;

  const series = new SeriesRepository();
  await seedConfiguration(tx, context);
  const weightSetId = await seedWeights(tx, context);
  await seedBaseline(tx, context, weightSetId);
  for (const item of DEMO_PACKAGES) {
    if (item.actualPct === 0) continue;
    await seedCertifiedClaim(tx, repository, { tenantId, projectId }, context, item);
    // The seed writes no events, so it builds the stored S-curve rows itself.
    const key = { tenantId, projectId, wbsNodeId: context.nodeIdOf(item.key) };
    await rebuildLeaf(tx, key, series);
  }
  await seedDemoMilestones(tx, context);
}

async function seedConfiguration(tx: TenantTransaction, context: DemoProgressContext) {
  const { tenantId, projectId } = context;
  await tx.insert(wbsProgressConfig).values(
    DEMO_PACKAGES.map((item) => ({
      tenantId,
      projectId,
      wbsNodeId: context.nodeIdOf(item.key),
      progressMethod: 'manual_percent',
      createdBy: context.contractor.userId,
      discipline: item.discipline,
      lbsNodeId: context.locationNodeId,
      responsibleOrgId: context.organisationIdOf(item.company),
      actualStart: item.actualPct === 0 ? null : addDays(context.today, DEMO_START_DAY),
    })),
  );
}

async function seedWeights(tx: TenantTransaction, context: DemoProgressContext): Promise<string> {
  const { tenantId, projectId, rootNodeId } = context;
  const leaves = DEMO_PACKAGES.map((item, index) => ({
    id: context.nodeIdOf(item.key),
    parentId: rootNodeId,
    code: item.key,
    sortOrder: index,
    weightBp: item.weightPct * BP_PER_PCT,
  }));
  const tree = buildTree([
    { id: rootNodeId, parentId: null, code: 'ROOT', sortOrder: 0 },
    ...leaves,
  ]);
  const { nanoByLeaf } = computeEffectiveWeights(
    tree,
    new Map(leaves.map((leaf) => [leaf.id, leaf.weightBp])),
  );

  const weightSetId = randomUUID();
  await tx.insert(progressWeightSet).values({
    id: weightSetId,
    tenantId,
    projectId,
    versionNo: 1,
    basis: 'manual',
    createdBy: context.contractor.userId,
  });
  await tx.insert(progressWeight).values(
    leaves.map((leaf) => ({
      tenantId,
      projectId,
      weightSetId,
      wbsNodeId: leaf.id,
      parentNodeId: rootNodeId,
      weightBp: leaf.weightBp,
      nano: nanoByLeaf.get(leaf.id) ?? null,
    })),
  );
  await tx
    .update(progressWeightSet)
    .set({ status: 'active', activatedBy: context.consultant.userId, activatedAt: new Date() })
    .where(eq(progressWeightSet.id, weightSetId));
  return weightSetId;
}

async function seedBaseline(
  tx: TenantTransaction,
  context: DemoProgressContext,
  weightSetId: string,
) {
  const { tenantId, projectId, today } = context;
  const baselineId = randomUUID();
  await tx
    .insert(baselineProgramme)
    .values({ id: baselineId, tenantId, projectId, kind: 'original', versionNo: 1, weightSetId });
  await tx.insert(plannedCurveOverride).values(
    DEMO_PACKAGES.flatMap((item) =>
      [
        { pointDate: addDays(today, DEMO_START_DAY), plannedPpm: 0 },
        { pointDate: today, plannedPpm: item.plannedPct * PPM_PER_PCT },
        { pointDate: addDays(today, DEMO_HANDOVER_DAY), plannedPpm: 100 * PPM_PER_PCT },
      ].map((point) => ({
        tenantId,
        projectId,
        baselineId,
        wbsNodeId: context.nodeIdOf(item.key),
        ...point,
      })),
    ),
  );
  await lockBaseline(tx, { tenantId, baselineId, lockedBy: context.consultant.userId });
}

async function seedCertifiedClaim(
  tx: TenantTransaction,
  repository: ProgressRepository,
  scope: { readonly tenantId: string; readonly projectId: string },
  context: DemoProgressContext,
  item: (typeof DEMO_PACKAGES)[number],
) {
  const wbsNodeId = context.nodeIdOf(item.key);
  const ppm = item.actualPct * PPM_PER_PCT;
  const entry = await repository.insertEntry(tx, {
    ...scope,
    wbsNodeId,
    asOfDate: context.today,
    claimedBy: context.contractor.userId,
    claimedByOrgId: context.contractor.orgId,
    claimedPpm: ppm,
    manualBp: item.actualPct * BP_PER_PCT,
  });
  const verificationId = randomUUID();
  await repository.insertVerification(tx, {
    id: verificationId,
    ...scope,
    entryId: entry.id,
    wbsNodeId,
    status: 'accepted',
    verifiedPpm: ppm,
    verifiedBy: context.consultant.userId,
    verifiedByOrgId: context.consultant.orgId,
  });
  await repository.saveCurrent(tx, {
    ...scope,
    wbsNodeId,
    claimedEntryId: entry.id,
    claimedPpm: ppm,
    claimedAsOf: entry.asOfDate,
    certifiedVerificationId: verificationId,
    certifiedPpm: ppm,
    certifiedAsOf: entry.asOfDate,
    certifiedEntrySeq: entry.entrySeq,
    rowVersion: 1,
  });
}
