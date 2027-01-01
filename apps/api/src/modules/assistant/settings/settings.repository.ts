import { and, eq, sql } from 'drizzle-orm';
import { type AI_FEATURES, ASSISTANT_FEATURE, ASSISTANT_LIMITS } from '@pm/contracts';
import {
  aiBudgetPeriods,
  aiFeatureSettings,
  aiProjectFeatureSettings,
  projects,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';

export type TenantSettings = typeof aiFeatureSettings.$inferSelect;
export type ProjectSwitch = Pick<
  typeof aiProjectFeatureSettings.$inferSelect,
  'projectId' | 'enabled' | 'rowVersion'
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

/** What a tenant has before anyone changes a setting: off, with the default budget offered. */
export const TENANT_DEFAULTS: TenantSettingsValues & { readonly rowVersion: number } = {
  enabled: false,
  maxClass: 'S1',
  retentionDays: ASSISTANT_LIMITS.defaultRetentionDays,
  monthlyBudgetMicroUsd: ASSISTANT_LIMITS.defaultMonthlyBudgetMicroUsd,
  acceptedBy: null,
  acceptedAt: null,
  statementVersion: null,
  rowVersion: 1,
};

export type AiFeature = (typeof AI_FEATURES)[number];

/**
 * Data access for one AI feature's switches, the assistant's unless another is named. Every method
 * runs inside a scoped transaction.
 */
export class AssistantSettingsRepository {
  constructor(private readonly feature: AiFeature = ASSISTANT_FEATURE) {}

  private get ofFeature() {
    return eq(aiFeatureSettings.feature, this.feature);
  }

  private switchOf(projectId: string) {
    return and(
      eq(aiProjectFeatureSettings.projectId, projectId),
      eq(aiProjectFeatureSettings.feature, this.feature),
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
        feature: this.feature,
        monthlyBudgetMicroUsd: TENANT_DEFAULTS.monthlyBudgetMicroUsd,
      })
      .onConflictDoNothing();
    const [row] = await tx.select().from(aiFeatureSettings).where(this.ofFeature).for('update');
    if (!row) throw new Error('The assistant settings row was not visible after creating it.');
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
    if (!row) throw new Error('Updating the assistant settings changed no row.');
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
          eq(aiBudgetPeriods.feature, this.feature),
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

  /** A project without a row is on; creating the row keeps it so until it is changed. */
  async lockProject(
    tx: TenantTransaction,
    tenantId: string,
    projectId: string,
  ): Promise<ProjectSwitch> {
    await tx
      .insert(aiProjectFeatureSettings)
      .values({ tenantId, projectId, feature: this.feature, enabled: true })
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
    enabled: boolean,
    userId: string,
  ): Promise<ProjectSwitch> {
    const [row] = await tx
      .update(aiProjectFeatureSettings)
      .set({
        enabled,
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
