import { and, eq, sql } from 'drizzle-orm';
import { ASSISTANT_FEATURE, ASSISTANT_LIMITS } from '@pm/contracts';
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

const ofAssistant = eq(aiFeatureSettings.feature, ASSISTANT_FEATURE);
const switchOf = (projectId: string) =>
  and(
    eq(aiProjectFeatureSettings.projectId, projectId),
    eq(aiProjectFeatureSettings.feature, ASSISTANT_FEATURE),
  );

/** Data access for the AI switches. Every method runs inside a scoped transaction. */
export class AssistantSettingsRepository {
  async findTenant(tx: TenantTransaction): Promise<TenantSettings | undefined> {
    const [row] = await tx.select().from(aiFeatureSettings).where(ofAssistant);
    return row;
  }

  /** Creates the row with the defaults if there is none, then locks it for this transaction. */
  async lockTenant(tx: TenantTransaction, tenantId: string): Promise<TenantSettings> {
    await tx
      .insert(aiFeatureSettings)
      .values({
        tenantId,
        feature: ASSISTANT_FEATURE,
        monthlyBudgetMicroUsd: TENANT_DEFAULTS.monthlyBudgetMicroUsd,
      })
      .onConflictDoNothing();
    const [row] = await tx.select().from(aiFeatureSettings).where(ofAssistant).for('update');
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
      .where(ofAssistant)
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
          eq(aiBudgetPeriods.feature, ASSISTANT_FEATURE),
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
    const [row] = await tx.select().from(aiProjectFeatureSettings).where(switchOf(projectId));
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
      .values({ tenantId, projectId, feature: ASSISTANT_FEATURE, enabled: true })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(aiProjectFeatureSettings)
      .where(switchOf(projectId))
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
      .where(switchOf(projectId))
      .returning();
    if (!row) throw new Error('Updating the assistant project switch changed no row.');
    return row;
  }
}
