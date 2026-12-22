import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { siteWeatherEntries } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Period } from './weather-days.js';

export type WeatherEntryRow = typeof siteWeatherEntries.$inferSelect;
export type NewWeatherEntry = typeof siteWeatherEntries.$inferInsert;

export interface ListedEntry extends WeatherEntryRow {
  readonly superseded: boolean;
}

/**
 * A later revision of the same day and organisation exists. Written out by hand: drizzle leaves a
 * column of the outer table unqualified here, and it would bind to `later`.
 */
const superseded = sql<boolean>`exists (
  select 1 from site_weather_entries later
  where later.tenant_id = site_weather_entries.tenant_id
    and later.project_id = site_weather_entries.project_id
    and later.site_date = site_weather_entries.site_date
    and later.owner_org_id = site_weather_entries.owner_org_id
    and later.revision > site_weather_entries.revision)`;

/** Data access for typed weather. Every method runs inside a `withScope` transaction. */
export class WeatherEntryRepository {
  /** Serialises the writers of one organisation's day until the transaction ends. */
  async lockDay(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    date: string,
  ): Promise<void> {
    const key = `weather-entry:${projectId}:${organisationId}:${date}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }

  async latest(
    tx: TenantTransaction,
    projectId: string,
    organisationId: string,
    date: string,
  ): Promise<WeatherEntryRow | undefined> {
    const [row] = await tx
      .select()
      .from(siteWeatherEntries)
      .where(
        and(
          eq(siteWeatherEntries.projectId, projectId),
          eq(siteWeatherEntries.ownerOrgId, organisationId),
          eq(siteWeatherEntries.siteDate, date),
        ),
      )
      .orderBy(desc(siteWeatherEntries.revision))
      .limit(1);
    return row;
  }

  async insert(tx: TenantTransaction, values: NewWeatherEntry): Promise<WeatherEntryRow> {
    const [row] = await tx.insert(siteWeatherEntries).values(values).returning();
    if (row === undefined) {
      throw new Error('Inserting a weather entry returned no row.');
    }
    return row;
  }

  /** Entries of the period, oldest day first. The scope limits them to one project. */
  async list(
    tx: TenantTransaction,
    projectId: string,
    { from, to }: Period,
    options: { readonly includeSuperseded: boolean; readonly limit: number },
  ): Promise<readonly ListedEntry[]> {
    return tx
      .select({ entry: siteWeatherEntries, superseded })
      .from(siteWeatherEntries)
      .where(
        and(
          eq(siteWeatherEntries.projectId, projectId),
          gte(siteWeatherEntries.siteDate, from),
          lte(siteWeatherEntries.siteDate, to),
          options.includeSuperseded ? undefined : sql`not ${superseded}`,
        ),
      )
      .orderBy(
        asc(siteWeatherEntries.siteDate),
        asc(siteWeatherEntries.ownerOrgId),
        asc(siteWeatherEntries.revision),
      )
      .limit(options.limit)
      .then((rows) => rows.map((row) => ({ ...row.entry, superseded: row.superseded })));
  }
}
