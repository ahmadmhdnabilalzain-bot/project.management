import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { InstanceRepository } from '../../platform/workflow/index.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/** The last approval instance of a submittal, which no other follows; null before the first. */
export async function latestInstance(
  tx: TenantTransaction,
  instances: Pick<InstanceRepository, 'listByRecord'>,
  submittalId: string,
) {
  const chain = await instances.listByRecord(tx, SUBMITTAL_RECORD_TYPE, submittalId);
  const followed = new Set(chain.map((link) => link.previousInstanceId));
  return chain.find((link) => !followed.has(link.id)) ?? null;
}
