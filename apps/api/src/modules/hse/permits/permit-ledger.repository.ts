/**
 * What hangs on a permit: its team, files, readings, check results, renewals, accepted overlaps and
 * history. All but the team is appended and never changed.
 */
import type { PtwStatus } from '@pm/contracts';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  attachments,
  ptwChecks,
  ptwConflictAcks,
  ptwReadings,
  ptwRenewals,
  ptwStatusHistory,
  ptwTeamMembers,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { workerNames } from '../../roster/index.js';
import { HsePlaces } from '../hse.places.repository.js';

export type ReadingRow = typeof ptwReadings.$inferSelect;
export type CheckRow = typeof ptwChecks.$inferSelect;
export interface TeamMember {
  readonly workerId: string | null;
  readonly userId: string | null;
  readonly employerOrgId: string;
  readonly role: string;
  readonly name: string;
}

export class PermitLedger extends HsePlaces {
  /** Names are read through the roster's port; only the holding company reads any row. */
  async team(tx: TenantTransaction, permitId: string): Promise<TeamMember[]> {
    const rows = await tx
      .select({
        workerId: ptwTeamMembers.workerId,
        userId: ptwTeamMembers.userId,
        employerOrgId: ptwTeamMembers.employerOrgId,
        role: ptwTeamMembers.role,
        displayName: users.displayName,
      })
      .from(ptwTeamMembers)
      .leftJoin(users, eq(users.id, ptwTeamMembers.userId))
      .where(eq(ptwTeamMembers.permitId, permitId))
      .orderBy(asc(ptwTeamMembers.role), asc(ptwTeamMembers.id));
    const names = await workerNames(
      tx,
      rows.flatMap((row) => (row.workerId === null ? [] : [row.workerId])),
    );
    return rows.map(({ displayName, ...row }) => ({
      ...row,
      name: (row.workerId === null ? displayName : names.get(row.workerId)) ?? '',
    }));
  }

  async replaceTeam(
    tx: TenantTransaction,
    permitId: string,
    members: (typeof ptwTeamMembers.$inferInsert)[],
  ): Promise<void> {
    await tx.delete(ptwTeamMembers).where(eq(ptwTeamMembers.permitId, permitId));
    if (members.length > 0) await tx.insert(ptwTeamMembers).values(members);
  }

  /** The files of the permit that passed their scan. */
  async availableFiles(tx: TenantTransaction, permitId: string): Promise<ReadonlySet<string>> {
    const rows = await tx
      .select({ id: attachments.id })
      .from(attachments)
      .where(
        and(
          eq(attachments.recordType, 'ptw'),
          eq(attachments.recordId, permitId),
          eq(attachments.status, 'clean'),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  readings(tx: TenantTransaction, permitId: string): Promise<ReadingRow[]> {
    return tx
      .select()
      .from(ptwReadings)
      .where(eq(ptwReadings.permitId, permitId))
      .orderBy(asc(ptwReadings.takenAt), asc(ptwReadings.id));
  }

  async addReading(tx: TenantTransaction, row: typeof ptwReadings.$inferInsert): Promise<void> {
    await tx.insert(ptwReadings).values(row);
  }

  /** The results of the last evaluation. */
  async latestChecks(tx: TenantTransaction, permitId: string): Promise<CheckRow[]> {
    const rows = await tx
      .select()
      .from(ptwChecks)
      .where(eq(ptwChecks.permitId, permitId))
      .orderBy(desc(ptwChecks.runNo), asc(ptwChecks.checkKey));
    return rows.filter((row) => row.runNo === rows[0]?.runNo);
  }

  async addChecks(
    tx: TenantTransaction,
    permitId: string,
    rows: Omit<typeof ptwChecks.$inferInsert, 'runNo'>[],
  ): Promise<void> {
    const runNo = ((await this.latestChecks(tx, permitId))[0]?.runNo ?? 0) + 1;
    await tx.insert(ptwChecks).values(rows.map((row) => ({ ...row, runNo })));
  }

  renewals(tx: TenantTransaction, permitId: string) {
    return tx
      .select()
      .from(ptwRenewals)
      .where(eq(ptwRenewals.permitId, permitId))
      .orderBy(asc(ptwRenewals.renewedAt));
  }

  async addRenewal(tx: TenantTransaction, row: typeof ptwRenewals.$inferInsert): Promise<void> {
    await tx.insert(ptwRenewals).values(row);
  }

  /** When each overlap of the permit was last accepted. */
  async acknowledged(tx: TenantTransaction, permitId: string): Promise<ReadonlyMap<string, Date>> {
    const rows = await tx
      .select({ id: ptwConflictAcks.conflictingPermitId, at: ptwConflictAcks.acknowledgedAt })
      .from(ptwConflictAcks)
      .where(eq(ptwConflictAcks.permitId, permitId))
      .orderBy(asc(ptwConflictAcks.acknowledgedAt));
    return new Map(rows.map((row) => [row.id, row.at]));
  }

  /** When each permit's place or time last changed: when it was last sent or renewed. */
  async lastChanged(
    tx: TenantTransaction,
    permitIds: readonly string[],
  ): Promise<ReadonlyMap<string, Date>> {
    const sent = await tx
      .select({ id: ptwStatusHistory.permitId, at: ptwStatusHistory.at })
      .from(ptwStatusHistory)
      .where(
        and(
          inArray(ptwStatusHistory.permitId, [...permitIds]),
          eq(ptwStatusHistory.toStatus, 'pending_checks'),
        ),
      );
    const renewed = await tx
      .select({ id: ptwRenewals.permitId, at: ptwRenewals.renewedAt })
      .from(ptwRenewals)
      .where(inArray(ptwRenewals.permitId, [...permitIds]));
    const latest = new Map<string, Date>();
    for (const { id, at } of [...sent, ...renewed]) {
      if (at > (latest.get(id) ?? new Date(0))) latest.set(id, at);
    }
    return latest;
  }

  async acknowledge(
    tx: TenantTransaction,
    row: typeof ptwConflictAcks.$inferInsert,
  ): Promise<void> {
    await tx.insert(ptwConflictAcks).values(row);
  }

  history(tx: TenantTransaction, permitId: string) {
    return tx
      .select()
      .from(ptwStatusHistory)
      .where(eq(ptwStatusHistory.permitId, permitId))
      .orderBy(asc(ptwStatusHistory.seq));
  }

  /**
   * What the permit was when it was first stopped, which a lift gives back: a stop that took over
   * another one is not a state of its own.
   */
  async statusBeforeStop(tx: TenantTransaction, permitId: string): Promise<PtwStatus> {
    const [line] = await tx
      .select({ from: ptwStatusHistory.fromStatus })
      .from(ptwStatusHistory)
      .where(
        and(
          eq(ptwStatusHistory.permitId, permitId),
          eq(ptwStatusHistory.toStatus, 'suspended'),
          ne(ptwStatusHistory.fromStatus, 'suspended'),
        ),
      )
      .orderBy(desc(ptwStatusHistory.seq))
      .limit(1);
    if (!line?.from) throw new Error(`Permit ${permitId} is suspended with no line of its stop.`);
    return line.from as PtwStatus;
  }

  async addHistory(
    tx: TenantTransaction,
    row: typeof ptwStatusHistory.$inferInsert,
  ): Promise<void> {
    await tx.insert(ptwStatusHistory).values(row);
  }
}
