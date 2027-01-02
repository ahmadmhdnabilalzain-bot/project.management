/**
 * The names the installation holds, read only to take them out of what is sent to an outside
 * model: everyone with an account, those removed included since old records still name them, and
 * the attendees and assignees without one that the asker's own minutes hold.
 */
import { isNotNull } from 'drizzle-orm';
import {
  meetingMinuteAttendees,
  meetingActions,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export async function accountNames(tx: TenantTransaction): Promise<string[]> {
  const rows = await tx.select({ name: users.displayName }).from(users);
  return rows.map((row) => row.name);
}

/** In the asker's scope, so that row security answers with nothing they may not read. */
export async function namesInMinutes(tx: TenantTransaction): Promise<string[]> {
  const attendees = await tx
    .selectDistinct({ name: meetingMinuteAttendees.personName })
    .from(meetingMinuteAttendees)
    .where(isNotNull(meetingMinuteAttendees.personName));
  const assignees = await tx
    .selectDistinct({ name: meetingActions.assigneeName })
    .from(meetingActions)
    .where(isNotNull(meetingActions.assigneeName));
  return [...attendees, ...assignees].flatMap(({ name }) => (name === null ? [] : [name]));
}

/** One list for each tenant, kept while the names stay the same, so that it is indexed once. */
export class NameLists {
  private readonly byTenant = new Map<string, readonly string[]>();

  keep(tenantId: string, names: readonly string[]): readonly string[] {
    const kept = this.byTenant.get(tenantId);
    if (kept?.length === names.length && kept.every((name, at) => name === names[at])) return kept;
    this.byTenant.set(tenantId, names);
    return names;
  }
}
