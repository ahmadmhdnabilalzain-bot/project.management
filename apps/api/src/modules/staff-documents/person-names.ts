import { inArray } from 'drizzle-orm';
import { users } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { workerNames } from '../roster/index.js';

/** The names of person records, from the worker or the signed-in user behind each. */
export async function personNames(
  tx: TenantTransaction,
  rows: readonly { readonly workerId: string | null; readonly userId: string | null }[],
): Promise<(row: { workerId: string | null; userId: string | null }) => string> {
  const workers = await workerNames(
    tx,
    rows.flatMap((row) => (row.workerId === null ? [] : [row.workerId])),
  );
  const userIds = rows.flatMap((row) => (row.userId === null ? [] : [row.userId]));
  const signedIn =
    userIds.length === 0
      ? []
      : await tx
          .select({ id: users.id, name: users.displayName })
          .from(users)
          .where(inArray(users.id, userIds));
  const userNames = new Map(signedIn.map((user) => [user.id, user.name]));
  return (row) => workers.get(row.workerId ?? '') ?? userNames.get(row.userId ?? '') ?? '';
}
