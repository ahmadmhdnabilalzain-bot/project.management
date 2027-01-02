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

/** How many askers' lists are kept: a list can hold every name of the installation. */
export const KEPT_NAME_LISTS = 50;

/**
 * One list for each asker, kept while the names stay the same, so that it is indexed once. The
 * lists differ between askers, since each reads other minutes. The names are sorted, because the
 * database promises no order; the list not asked for longest is dropped first.
 */
export class NameLists {
  private readonly byAsker = new Map<string, readonly string[]>();

  keep(
    { tenantId, userId }: { readonly tenantId: string; readonly userId: string },
    names: readonly string[],
  ): readonly string[] {
    const key = `${tenantId}:${userId}`;
    const sorted = [...names].sort();
    const kept = this.byAsker.get(key);
    const same = kept?.length === sorted.length && kept.every((name, at) => name === sorted[at]);
    const list = same ? kept : sorted;
    // Put back at the end: a map keeps its keys in the order they were added.
    this.byAsker.delete(key);
    this.byAsker.set(key, list);
    const [oldest] = this.byAsker.keys();
    if (this.byAsker.size > KEPT_NAME_LISTS && oldest !== undefined) this.byAsker.delete(oldest);
    return list;
  }
}
