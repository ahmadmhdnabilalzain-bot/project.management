/**
 * The plan of the plan world's tree, so that it has a curve: A1 and A2 weigh 30% each, B 40%, all
 * planned in one line from `start` to `finish`, on an active weight set and a locked baseline.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { lockBaseline } from '../../src/modules/progress/baseline-lock.js';
import { Database } from '../../src/platform/database/database.js';
import {
  baselineProgramme,
  plannedCurveOverride,
  progressWeight,
  progressWeightSet,
} from '../../src/platform/database/schema/index.js';
import { NODES, PROJECT, type PlanWorld, TENANT } from './plan-world.js';

const WEIGHTS = [
  { wbsNodeId: NODES.a, parentNodeId: NODES.root, weightBp: 6000, nano: null },
  { wbsNodeId: NODES.a1, parentNodeId: NODES.a, weightBp: 5000, nano: 300_000_000n },
  { wbsNodeId: NODES.a2, parentNodeId: NODES.a, weightBp: 5000, nano: 300_000_000n },
  { wbsNodeId: NODES.b, parentNodeId: NODES.root, weightBp: 4000, nano: 400_000_000n },
] as const;

export async function planTheWorld(
  world: PlanWorld,
  dates: { readonly start: string; readonly finish: string },
): Promise<void> {
  const scope = { tenantId: TENANT, projectId: PROJECT };
  const author = world.members.planner.userId;
  const approver = world.members.resident.userId;
  // Written as provisioning does, never as the runtime role.
  const provisioning = new Database(world.fixture.adminPool, 10_000, {
    requireRestrictedRole: false,
  });
  await provisioning.withScope(scope, async (tx) => {
    const weightSetId = randomUUID();
    await tx
      .insert(progressWeightSet)
      .values({ ...scope, id: weightSetId, versionNo: 1, basis: 'manual', createdBy: author });
    await tx
      .insert(progressWeight)
      .values(WEIGHTS.map((weight) => ({ ...scope, weightSetId, ...weight })));
    await tx
      .update(progressWeightSet)
      .set({ status: 'active', activatedBy: approver, activatedAt: new Date() })
      .where(eq(progressWeightSet.id, weightSetId));
    const baselineId = randomUUID();
    await tx
      .insert(baselineProgramme)
      .values({ ...scope, id: baselineId, kind: 'original', versionNo: 1, weightSetId });
    await tx.insert(plannedCurveOverride).values(
      [NODES.a1, NODES.a2, NODES.b].flatMap((wbsNodeId) => [
        { ...scope, baselineId, wbsNodeId, pointDate: dates.start, plannedPpm: 0 },
        { ...scope, baselineId, wbsNodeId, pointDate: dates.finish, plannedPpm: 1_000_000 },
      ]),
    );
    await lockBaseline(tx, { tenantId: TENANT, baselineId, lockedBy: approver });
  });
}
