import { count, eq, sql } from 'drizzle-orm';
import {
  tenderBoqItems,
  tenderCriteria,
  tenderDraftItems,
  tenderInvitations,
  tenderIssueItems,
  tenderIssues,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { TenderKey } from '../package/package.repository.js';
import type { PackageContents } from './issue-rules.js';

export interface FrozenItem {
  readonly drawingRevisionId: string;
  readonly fileSha256: string | null;
}

/** Reads what a draft holds and writes the frozen first issue. */
export class IssueRepository {
  async contents(tx: TenantTransaction, tenderId: string): Promise<PackageContents> {
    const of = async (
      table:
        | typeof tenderDraftItems
        | typeof tenderCriteria
        | typeof tenderBoqItems
        | typeof tenderInvitations,
    ): Promise<number> => {
      const [row] = await tx
        .select({ rows: count() })
        .from(table)
        .where(eq(table.tenderId, tenderId));
      return row?.rows ?? 0;
    };
    // One after another: a transaction has one connection.
    return {
      documents: await of(tenderDraftItems),
      criteria: await of(tenderCriteria),
      boqItems: await of(tenderBoqItems),
      invitations: await of(tenderInvitations),
    };
  }

  async databaseNow(tx: TenantTransaction): Promise<Date> {
    const result = await tx.execute<{ now: string }>(sql`select clock_timestamp() as now`);
    return new Date(result.rows[0]?.now ?? Number.NaN);
  }

  async draftRevisionIds(tx: TenantTransaction, tenderId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: tenderDraftItems.drawingRevisionId })
      .from(tenderDraftItems)
      .where(eq(tenderDraftItems.tenderId, tenderId))
      .orderBy(tenderDraftItems.position);
    return rows.map((row) => row.id);
  }

  async writeIssue(
    tx: TenantTransaction,
    key: TenderKey,
    issue: { issuedBy: string; issuedAt: Date; baselineSetIds: readonly string[] },
    items: readonly FrozenItem[],
  ): Promise<void> {
    const [created] = await tx
      .insert(tenderIssues)
      .values({ ...key, ...issue, baselineSetIds: [...issue.baselineSetIds], issueNo: 0 })
      .returning({ id: tenderIssues.id });
    if (created === undefined) throw new Error('An inserted issue returns its id.');
    await tx
      .insert(tenderIssueItems)
      .values(items.map((item, position) => ({ ...key, ...item, issueId: created.id, position })));
  }
}
