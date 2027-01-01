/**
 * The names of everyone with an account in the installation, those removed included, since old
 * records still name them. Read only to take them out of what is sent to an outside model.
 */
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { users } from '../../../platform/database/schema/users.js';

export async function personNames(tx: TenantTransaction): Promise<string[]> {
  const rows = await tx.select({ name: users.displayName }).from(users);
  return rows.map((row) => row.name);
}
