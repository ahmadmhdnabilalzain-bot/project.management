import { and, eq, sql } from 'drizzle-orm';
import { ASSISTANT_LIMITS } from '@pm/contracts';
import {
  aiBudgetPeriods,
  aiFeatureSettings,
  aiProjectFeatureSettings,
  projects,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type AiFeature, ASSISTANT } from './ai-feature.js';

export type TenantSettings = typeof aiFeatureSettings.$inferSelect;
export type ProjectSwitch = Pick<
  typeof aiProjectFeatureSettings.$inferSelect,
  'projectId' | 'enabled' | 'rowVersion' | 'guestTermsConfirmedAt'
>;

export type TenantSettingsValues = Pick<
  TenantSettings,
  | 'enabled'
  | 'maxClass'
  | 'retentionDays'
  | 'monthlyBudgetMicroUsd'
  | 'acceptedBy'
  | 'acceptedAt'
  | 'statementVersion'
>;

/** What a tenant has before anyone changes a setting: off, with the feature's default budget. */
export const tenantDefaults = (
  of: AiFeature,
): TenantSettingsValues & { readonly rowVersion: number } => ({
  enabled: false,
  maxClass: 'S1',
  retentionDays: ASSISTANT_LIMITS.defaultRetentionDays,
  monthlyBudgetMicroUsd: of.defaultMonthlyBudgetMicroUsd,
  acceptedBy: null,
  acceptedAt: null,
  statementVersion: null,
  rowVersion: 1,
});

/** Data access for the AI switches. Every method runs inside a scoped transaction. */
export class AssistantSettingsRepository {
  constructor(readonly of: AiFeature = ASSISTANT) {}

  private get ofFeature() {
    return eq(aiFeatureSettings.feature, this.of.feature);
  }

  private switchOf(projectId: string) {
    return and(
      eq(aiProjectFeatureSettings.projectId, projectId),
      eq(aiProjectFeatureSettings.feature, this.of.feature),
    );
  }

  async findTenant(tx: TenantTransaction): Promise<TenantSettings | undefined> {
    const [row] = await tx.select().from(aiFeatureSettings).where(this.ofFeature);
    return row;
  }

  /** Creates the row with the defaults if there is none, then locks it for this transaction. */
  async lockTenant(tx: TenantTransaction, tenantId: string): Promise<TenantSettings> {
    await tx
      .insert(aiFeatureSettings)
      .values({
        tenantId,
        feature: this.of.feature,
        monthlyBudgetMicroUsd: this.of.defaultMonthlyBudgetMicroUsd,
      })
      .onConflictDoNothing();
    const [row] = await tx.select().from(aiFeatureSettings).where(this.ofFeature).for('update');
    if (!row) throw new Error('The AI settings row was not visible after creating it.');
    return row;
  }

  async updateTenant(
    tx: TenantTransaction,
    values: TenantSettingsValues,
    userId: string,
  ): Promise<TenantSettings> {
    const [row] = await tx
      .update(aiFeatureSettings)
      .set({
        ...values,
        updatedBy: userId,
        updatedAt: sql`now()`,
        rowVersion: sql`${aiFeatureSettings.rowVersion} + 1`,
      })
      .where(this.ofFeature)
      .returning();
    if (!row) throw new Error('Updating the AI settings changed no row.');
    return row;
  }

  /**
   * A changed limit applies to new reservations of this month: it never drops below what is
   * already reserved or spent, so the period's check always holds.
   */
  async applyLimit(tx: TenantTransaction, periodStart: string, limit: number): Promise<void> {
    await tx
      .update(aiBudgetPeriods)
      .set({
        limitMicroUsd: sql`greatest(${limit}::bigint, ${aiBudgetPeriods.reservedMicroUsd} + ${aiBudgetPeriods.spentMicroUsd})`,
      })
      .where(
        and(
          eq(aiBudgetPeriods.feature, this.of.feature),
          eq(aiBudgetPeriods.periodStart, periodStart),
        ),
      );
  }

  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  async findProject(tx: TenantTransaction, projectId: string): Promise<ProjectSwitch | undefined> {
    const [row] = await tx.select().from(aiProjectFeatureSettings).where(this.switchOf(projectId));
    return row;
  }

  /** Creating the row keeps the feature's default for a project until it is changed. */
  async lockProject(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
  ): Promise<ProjectSwitch> {
    await tx
      .insert(aiProjectFeatureSettings)
      .values({
        tenantId,
        projectId,
        feature: this.of.feature,
        enabled: this.of.projectDefaultOn,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(aiProjectFeatureSettings)
      .where(this.switchOf(projectId))
      .for('update');
    if (!row) throw new Error('The assistant project switch was not visible after creating it.');
    return row;
  }

  async updateProject(
    tx: TenantTransaction,
    projectId: string,
    change: {
      readonly enabled: boolean;
      readonly guestTerms: 'keep' | 'confirm' | 'withdraw';
    },
    userId: string,
  ): Promise<ProjectSwitch> {
    const [row] = await tx
      .update(aiProjectFeatureSettings)
      .set({
        enabled: change.enabled,
        ...(change.guestTerms === 'confirm' && {
          guestTermsConfirmedBy: userId,
          guestTermsConfirmedAt: sql`now()`,
        }),
        ...(change.guestTerms === 'withdraw' && {
          guestTermsConfirmedBy: null,
          guestTermsConfirmedAt: null,
        }),
        updatedBy: userId,
        updatedAt: sql`now()`,
        rowVersion: sql`${aiProjectFeatureSettings.rowVersion} + 1`,
      })
      .where(this.switchOf(projectId))
      .returning();
    if (!row) throw new Error('Updating the assistant project switch changed no row.');
    return row;
  }
}
