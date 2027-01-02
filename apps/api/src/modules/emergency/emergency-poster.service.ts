import type { EmergencyPlanView } from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { type EmergencyViewer, standingOf } from './emergency.access.js';
import { record } from './emergency.audit.js';
import { emergencyNotFound, planEmpty } from './emergency.errors.js';
import { EmergencyWrites } from './emergency.writes.js';

/** What goes on the wall: read at the moment of printing, refused when it would say nothing. */
export class EmergencyPosterService extends EmergencyWrites {
  async print(tx: TenantTransaction, viewer: EmergencyViewer): Promise<EmergencyPlanView> {
    const standing = await standingOf(this.deps.repository, tx, viewer);
    const plan = await this.deps.repository.plan(tx, viewer.projectId);
    if (plan === undefined) throw emergencyNotFound();
    const view = await this.tree(tx, viewer, standing);
    if (!view.entries.some(({ status }) => status === 'active')) throw planEmpty();
    await record(
      this.deps.audit,
      tx,
      viewer,
      'emergency.poster_printed',
      'emergency_plan',
      plan.id,
    );
    return view;
  }
}
