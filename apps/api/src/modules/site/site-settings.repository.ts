import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { SiteCompanyListResponse, SiteSettingsResponse } from '@pm/contracts';
import {
  organisations,
  participants,
  projects,
  siteProjectSettings,
  siteWeatherEntries,
} from '../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** What is stored. Whether the caller may change it is worked out per request. */
export type SiteSettings = Omit<SiteSettingsResponse, 'mayChange' | 'severalMainContractors'>;
export type SiteCompany = SiteCompanyListResponse['items'][number];
export type SiteSettingsValues = Omit<SiteSettings, 'projectId' | 'rowVersion' | 'timeZone'>;

/** What a project has before anyone changes a setting: the same values as the column defaults. */
export const SETTINGS_DEFAULTS: Omit<SiteSettings, 'projectId'> = {
  timeZone: 'Asia/Dubai',
  submitDueTime: '18:00',
  overdueAlertTime: '20:00',
  reviewWorkingDays: 1,
  countersignWorkingDays: 2,
  lockWorkingDays: 3,
  backfillWorkingDays: 3,
  geofenceBufferM: 100,
  timeSkewMinutes: 10,
  dsrGranularity: 'site',
  requiredReporterOrgIds: [],
  weatherProviderKey: 'manual',
  weatherStationId: null,
  maxStationDistanceM: 25_000,
  rowVersion: 1,
};

type Row = typeof siteProjectSettings.$inferSelect;

/** Postgres returns `time` as HH:MM:SS; the contract speaks to the minute. */
const toMinute = (value: string): string => value.slice(0, 5);

const toSettings = (row: Row): SiteSettings => ({
  projectId: row.projectId,
  timeZone: row.timeZone as SiteSettings['timeZone'],
  submitDueTime: toMinute(row.submitDueTime),
  overdueAlertTime: toMinute(row.overdueAlertTime),
  reviewWorkingDays: row.reviewWd,
  countersignWorkingDays: row.countersignWd,
  lockWorkingDays: row.lockWd,
  backfillWorkingDays: row.backfillWd,
  geofenceBufferM: row.geofenceBufferM,
  timeSkewMinutes: row.timeSkewMinutes,
  dsrGranularity: row.dsrGranularity as SiteSettings['dsrGranularity'],
  requiredReporterOrgIds: row.requiredReporterOrgIds,
  weatherProviderKey: row.weatherProviderKey as SiteSettings['weatherProviderKey'],
  weatherStationId: row.weatherStationId,
  maxStationDistanceM: row.maxStationDistanceM,
  rowVersion: row.rowVersion,
});

const toColumns = (values: SiteSettingsValues) => {
  const {
    reviewWorkingDays,
    countersignWorkingDays,
    lockWorkingDays,
    backfillWorkingDays,
    ...rest
  } = values;
  return {
    ...rest,
    reviewWd: reviewWorkingDays,
    countersignWd: countersignWorkingDays,
    lockWd: lockWorkingDays,
    backfillWd: backfillWorkingDays,
  };
};

/** Data access for a project's site settings. Every method runs inside a `withScope` transaction. */
export class SiteSettingsRepository {
  /** `projects` is tenant scoped, so another tenant's project does not exist here. */
  async projectExists(tx: TenantTransaction, projectId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    return rows.length > 0;
  }

  /** The stored settings, or the defaults of a project nobody has configured. */
  async find(tx: TenantTransaction, projectId: string): Promise<SiteSettings> {
    const [row] = await tx
      .select()
      .from(siteProjectSettings)
      .where(eq(siteProjectSettings.projectId, projectId));
    return row === undefined ? { projectId, ...SETTINGS_DEFAULTS } : toSettings(row);
  }

  /** Creates the row with the defaults if there is none, then locks it for this transaction. */
  async lock(tx: TenantTransaction, tenantId: string, projectId: string): Promise<SiteSettings> {
    await tx.insert(siteProjectSettings).values({ tenantId, projectId }).onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(siteProjectSettings)
      .where(eq(siteProjectSettings.projectId, projectId))
      .for('update');
    if (row === undefined) {
      throw new Error('The site settings row was not visible after creating it.');
    }
    return toSettings(row);
  }

  async update(
    tx: TenantTransaction,
    projectId: string,
    values: SiteSettingsValues,
    userId: string,
  ): Promise<SiteSettings> {
    const [row] = await tx
      .update(siteProjectSettings)
      .set({ ...toColumns(values), updatedBy: userId, updatedAt: sql`now()` })
      .where(eq(siteProjectSettings.projectId, projectId))
      .returning();
    if (row === undefined) {
      throw new Error('Updating the site settings changed no row.');
    }
    return toSettings(row);
  }

  /**
   * The companies with a login on the project, and no removed one beyond those a setting or an
   * entry still refers to, which keeps its name there.
   */
  async companies(tx: TenantTransaction, projectId: string): Promise<SiteCompany[]> {
    const rows = await tx
      .select({
        organisationId: participants.organisationId,
        nameEn: organisations.legalNameEn,
        nameAr: organisations.legalNameAr,
        status: participants.status,
        deletedAt: participants.deletedAt,
      })
      .from(participants)
      .innerJoin(organisations, eq(organisations.id, participants.organisationId))
      .where(and(eq(participants.projectId, projectId), eq(participants.accessMode, 'user')))
      .orderBy(organisations.legalNameEn, organisations.id);
    const settings = await this.find(tx, projectId);
    const typed = await tx
      .selectDistinct({ organisationId: siteWeatherEntries.ownerOrgId })
      .from(siteWeatherEntries)
      .where(eq(siteWeatherEntries.projectId, projectId));
    const referenced = new Set([
      ...settings.requiredReporterOrgIds,
      ...typed.map((row) => row.organisationId),
    ]);
    const byId = new Map<string, SiteCompany>();
    const listed = rows.filter(
      (row) =>
        (row.status !== 'removed' && row.deletedAt === null) || referenced.has(row.organisationId),
    );
    for (const { status, deletedAt, ...company } of listed) {
      const isCurrent = status === 'active' && deletedAt === null;
      const earlier = byId.get(company.organisationId);
      byId.set(company.organisationId, {
        ...company,
        canReport: isCurrent || (earlier?.canReport ?? false),
      });
    }
    return [...byId.values()];
  }

  /**
   * Which of these organisations can report: an active participation with a login, not deleted
   * (RULINGS sections 14 and 15). A record-only company never types anything.
   */
  /** The main contractors that work on the project with a login: who reports when none is named. */
  async mainContractors(tx: TenantTransaction, projectId: string): Promise<readonly string[]> {
    const rows = await tx
      .selectDistinct({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          eq(participants.partyType, 'main_contractor'),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.organisationId);
  }

  async eligibleReporters(
    tx: TenantTransaction,
    projectId: string,
    organisationIds: readonly string[],
    classes?: readonly string[],
  ): Promise<readonly string[]> {
    if (organisationIds.length === 0) return [];
    const rows = await tx
      .selectDistinct({ organisationId: participants.organisationId })
      .from(participants)
      .where(
        and(
          eq(participants.projectId, projectId),
          inArray(participants.organisationId, [...organisationIds]),
          eq(participants.status, 'active'),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
          classes === undefined ? undefined : inArray(participants.partyClass, [...classes]),
        ),
      );
    return rows.map((row) => row.organisationId);
  }
}
