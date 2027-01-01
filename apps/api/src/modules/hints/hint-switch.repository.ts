import { eq, sql } from 'drizzle-orm';
import { aiHintProjectSettings, projects } from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface HintSwitchRow {
  readonly enabled: boolean;
  readonly guestTermsConfirmedBy: string | null;
  readonly guestTermsConfirmedAt: Date | null;
  readonly rowVersion: number;
}

export type HintSwitchValues = Omit<HintSwitchRow, 'rowVersion'>;

const columns = {
  enabled: aiHintProjectSettings.enabled,
  guestTermsConfirmedBy: aiHintProjectSettings.guestTermsConfirmedBy,
  guestTermsConfirmedAt: aiHintProjectSettings.guestTermsConfirmedAt,
  rowVersion: aiHintProjectSettings.rowVersion,
};

/** Data access for a project's hint switch. Every method runs in a project-scoped transaction. */
export class HintSwitchRepository {
  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async find(tx: TenantTransaction, projectId: string): Promise<HintSwitchRow | undefined> {
    const [row] = await tx
      .select(columns)
      .from(aiHintProjectSettings)
      .where(eq(aiHintProjectSettings.projectId, projectId));
    return row;
  }

  /** Creates the row, off, if there is none, then locks it for this transaction. */
  async lock(tx: TenantTransaction, tenantId: string, projectId: string): Promise<HintSwitchRow> {
    await tx.insert(aiHintProjectSettings).values({ tenantId, projectId }).onConflictDoNothing();
    const [row] = await tx
      .select(columns)
      .from(aiHintProjectSettings)
      .where(eq(aiHintProjectSettings.projectId, projectId))
      .for('update');
    if (!row) throw new Error('The hint switch was not visible after creating it.');
    return row;
  }

  async update(
    tx: TenantTransaction,
    projectId: string,
    values: HintSwitchValues,
    userId: string,
  ): Promise<HintSwitchRow> {
    const [row] = await tx
      .update(aiHintProjectSettings)
      .set({ ...values, updatedBy: userId, updatedAt: sql`now()` })
      .where(eq(aiHintProjectSettings.projectId, projectId))
      .returning(columns);
    if (!row) throw new Error('Updating the hint switch changed no row.');
    return row;
  }
}
