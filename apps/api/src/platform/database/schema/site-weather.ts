import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgPolicy,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  DSR_GRANULARITIES,
  MAX_WEATHER_REASON_LENGTH,
  SITE_TIME_ZONES,
  WEATHER_EVENTS,
  WEATHER_LIMITS,
  WEATHER_PROVIDER_KEYS,
} from '@pm/contracts';
import { actorForeignKeys } from './actor-keys.js';
import { actorColumns, inList, tenantIdColumn } from './common.js';
import { currentPartyOrgId, currentProjectId } from './current-scope.js';
import { currentTenantId } from './current-tenant.js';
import { organisations } from './organisations.js';
import { projects } from './projects.js';
import { users } from './users.js';

/** The policy of a project-scoped table (class WSH): both ids must be the bound ones. */
const tenantProjectScope = (tenantId: unknown, projectId: unknown) => {
  const scoped = sql`${tenantId} = ${currentTenantId} and ${projectId} = ${currentProjectId}`;
  return pgPolicy('tenant_project_scope', {
    for: 'all',
    to: 'pm_app',
    using: scoped,
    withCheck: scoped,
  });
};

const within = (column: unknown, { min, max }: { readonly min: number; readonly max: number }) =>
  sql`${column} between ${sql.raw(String(min))} and ${sql.raw(String(max))}`;

/**
 * Site reporting settings, one row per project, created on the first change (design 03 section
 * 2.3). Until then the column defaults apply; the service reads them from `SETTINGS_DEFAULTS`.
 */
export const siteProjectSettings = pgTable(
  'site_project_settings',
  {
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    timeZone: text('time_zone').notNull().default('Asia/Dubai'),
    submitDueTime: time('submit_due_time').notNull().default('18:00'),
    overdueAlertTime: time('overdue_alert_time').notNull().default('20:00'),
    reviewWd: smallint('review_wd').notNull().default(1),
    countersignWd: smallint('countersign_wd').notNull().default(2),
    lockWd: smallint('lock_wd').notNull().default(3),
    backfillWd: smallint('backfill_wd').notNull().default(3),
    geofenceBufferM: integer('geofence_buffer_m').notNull().default(100),
    timeSkewMinutes: smallint('time_skew_minutes').notNull().default(10),
    dsrGranularity: text('dsr_granularity').notNull().default('site'),
    requiredReporterOrgIds: uuid('required_reporter_org_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    weatherProviderKey: text('weather_provider_key').notNull().default('manual'),
    weatherStationId: text('weather_station_id'),
    maxStationDistanceM: integer('max_station_distance_m').notNull().default(25_000),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    rowVersion: integer('row_version').notNull().default(1),
    ...actorColumns(),
  },
  (table) => [
    primaryKey({ name: 'site_project_settings_pk', columns: [table.tenantId, table.projectId] }),
    foreignKey({
      name: 'site_project_settings_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    ...actorForeignKeys(table, 'site_project_settings'),
    check('site_project_settings_time_zone_valid', inList(table.timeZone, SITE_TIME_ZONES)),
    check(
      'site_project_settings_alert_after_due',
      sql`${table.overdueAlertTime} >= ${table.submitDueTime}`,
    ),
    check(
      'site_project_settings_working_days_valid',
      sql`${table.reviewWd} between 0 and 30 and ${table.countersignWd} between ${table.reviewWd} and 30 and ${table.lockWd} between ${table.countersignWd} and 30 and ${table.backfillWd} between 0 and 30`,
    ),
    check(
      'site_project_settings_distances_valid',
      sql`${table.geofenceBufferM} between 0 and 5000 and ${table.maxStationDistanceM} between 0 and 200000`,
    ),
    check('site_project_settings_skew_valid', sql`${table.timeSkewMinutes} between 0 and 120`),
    check(
      'site_project_settings_granularity_valid',
      inList(table.dsrGranularity, DSR_GRANULARITIES),
    ),
    check(
      'site_project_settings_provider_valid',
      inList(table.weatherProviderKey, WEATHER_PROVIDER_KEYS),
    ),
    check(
      'site_project_settings_station_format',
      sql`${table.weatherStationId} is null or ${table.weatherStationId} ~ '^[A-Za-z0-9_.-]{1,64}$'`,
    ),
    check('site_project_settings_row_version_positive', sql`${table.rowVersion} >= 1`),
    tenantProjectScope(table.tenantId, table.projectId),
  ],
).enableRLS();

/**
 * Readings from a weather provider (a measure not reported is null), append only: a provider's correction of a reading is a new
 * row with the next `revision`, so the value someone once relied on stays readable. The unit of
 * each measure is in its column name.
 */
export const weatherObservations = pgTable(
  'weather_observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    /** The project's zone when the reading was stored: calendar days are counted in it. */
    timeZone: text('time_zone').notNull(),
    source: text('source').notNull(),
    stationId: text('station_id').notNull(),
    revision: integer('revision').notNull().default(1),
    distanceToSiteM: integer('distance_to_site_m').notNull(),
    temperatureC: numeric('temperature_c', { precision: 4, scale: 1, mode: 'number' }),
    humidityPct: numeric('humidity_pct', { precision: 4, scale: 1, mode: 'number' }),
    heatIndexC: numeric('heat_index_c', { precision: 4, scale: 1, mode: 'number' }),
    heatIndexFormulaVersion: text('heat_index_formula_version'),
    windSpeedKmh: numeric('wind_speed_kmh', { precision: 5, scale: 1, mode: 'number' }),
    visibilityM: integer('visibility_m'),
    rainMm: numeric('rain_mm', { precision: 5, scale: 1, mode: 'number' }),
    events: text('events')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    rawPayloadHash: text('raw_payload_hash').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'weather_observations_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    unique('weather_observations_reading_revision_uq').on(
      table.tenantId,
      table.projectId,
      table.source,
      table.stationId,
      table.observedAt,
      table.revision,
    ),
    index('weather_observations_period_idx').on(
      table.tenantId,
      table.projectId,
      table.observedAt,
      table.id,
    ),
    check(
      'weather_observations_says_something',
      sql`num_nonnulls(${table.temperatureC}, ${table.humidityPct}, ${table.windSpeedKmh}, ${table.visibilityM}, ${table.rainMm}) > 0 or cardinality(${table.events}) > 0`,
    ),
    check('weather_observations_time_zone_valid', inList(table.timeZone, SITE_TIME_ZONES)),
    check('weather_observations_source_format', sql`${table.source} ~ '^[a-z][a-z0-9_]{0,39}$'`),
    check(
      'weather_observations_station_format',
      sql`${table.stationId} ~ '^[A-Za-z0-9_.-]{1,64}$'`,
    ),
    check('weather_observations_revision_positive', sql`${table.revision} >= 1`),
    check(
      'weather_observations_distance_range',
      within(table.distanceToSiteM, WEATHER_LIMITS.distanceToSiteM),
    ),
    check(
      'weather_observations_temperature_range',
      within(table.temperatureC, WEATHER_LIMITS.temperatureC),
    ),
    check(
      'weather_observations_humidity_range',
      within(table.humidityPct, WEATHER_LIMITS.humidityPct),
    ),
    check(
      'weather_observations_heat_index_range',
      sql`${table.heatIndexC} is null or ${within(table.heatIndexC, WEATHER_LIMITS.heatIndexC)}`,
    ),
    check(
      'weather_observations_heat_index_versioned',
      sql`(${table.heatIndexC} is null) = (${table.heatIndexFormulaVersion} is null) and coalesce(length(${table.heatIndexFormulaVersion}), 0) <= 40`,
    ),
    check(
      'weather_observations_wind_range',
      within(table.windSpeedKmh, WEATHER_LIMITS.windSpeedKmh),
    ),
    check(
      'weather_observations_visibility_range',
      within(table.visibilityM, WEATHER_LIMITS.visibilityM),
    ),
    check('weather_observations_rain_range', within(table.rainMm, WEATHER_LIMITS.rainMm)),
    check(
      'weather_observations_events_valid',
      sql`${table.events} <@ ARRAY[${sql.raw(WEATHER_EVENTS.map((event) => `'${event}'`).join(', '))}]::text[]`,
    ),
    check('weather_observations_hash_format', sql`${table.rawPayloadHash} ~ '^[0-9a-f]{64}$'`),
    tenantProjectScope(table.tenantId, table.projectId),
  ],
).enableRLS();

/** The bound organisation takes part in the bound project, with a login, in one of these states. */
const boundPartyIs = (statuses: string) =>
  sql`exists (select 1 from participants p where p.tenant_id = ${currentTenantId} and p.project_id = ${currentProjectId} and p.organisation_id = ${currentPartyOrgId} and p.status in (${sql.raw(statuses)}) and p.access_mode = 'user' and p.deleted_at is null)`;

/**
 * Weather a person typed for a site day (design 03 section 3.2.1), one line of revisions per
 * reporting organisation. Append only. The daily report takes its summary from here (slice M06-6a).
 *
 * Everyone who takes part reads every entry. An organisation writes only its own, only while its
 * participation is active: the database enforces both (RULINGS section 15).
 */
export const siteWeatherEntries = pgTable(
  'site_weather_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantIdColumn(),
    projectId: uuid('project_id').notNull(),
    ownerOrgId: uuid('owner_org_id').notNull(),
    siteDate: date('site_date').notNull(),
    timeZone: text('time_zone').notNull(),
    revision: integer('revision').notNull().default(1),
    temperatureMinC: numeric('temperature_min_c', { precision: 4, scale: 1, mode: 'number' }),
    temperatureMaxC: numeric('temperature_max_c', { precision: 4, scale: 1, mode: 'number' }),
    humidityMaxPct: numeric('humidity_max_pct', { precision: 4, scale: 1, mode: 'number' }),
    windMaxKmh: numeric('wind_max_kmh', { precision: 5, scale: 1, mode: 'number' }),
    rainMm: numeric('rain_mm', { precision: 5, scale: 1, mode: 'number' }),
    events: text('events')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    reason: text('reason').notNull(),
    recordedBy: uuid('recorded_by').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'site_weather_entries_project_fk',
      columns: [table.tenantId, table.projectId],
      foreignColumns: [projects.tenantId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'site_weather_entries_owner_org_fk',
      columns: [table.tenantId, table.ownerOrgId],
      foreignColumns: [organisations.tenantId, organisations.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'site_weather_entries_recorded_by_fk',
      columns: [table.tenantId, table.recordedBy],
      foreignColumns: [users.tenantId, users.id],
    }),
    unique('site_weather_entries_day_revision_uq').on(
      table.tenantId,
      table.projectId,
      table.siteDate,
      table.ownerOrgId,
      table.revision,
    ),
    check('site_weather_entries_time_zone_valid', inList(table.timeZone, SITE_TIME_ZONES)),
    check('site_weather_entries_revision_positive', sql`${table.revision} >= 1`),
    check(
      'site_weather_entries_says_something',
      sql`num_nonnulls(${table.temperatureMinC}, ${table.temperatureMaxC}, ${table.humidityMaxPct}, ${table.windMaxKmh}, ${table.rainMm}) > 0 or cardinality(${table.events}) > 0`,
    ),
    check(
      'site_weather_entries_temperature_range',
      sql`${within(table.temperatureMinC, WEATHER_LIMITS.temperatureC)} and ${within(table.temperatureMaxC, WEATHER_LIMITS.temperatureC)} and ${table.temperatureMinC} <= ${table.temperatureMaxC}`,
    ),
    check(
      'site_weather_entries_humidity_range',
      within(table.humidityMaxPct, WEATHER_LIMITS.humidityPct),
    ),
    check('site_weather_entries_wind_range', within(table.windMaxKmh, WEATHER_LIMITS.windSpeedKmh)),
    check('site_weather_entries_rain_range', within(table.rainMm, WEATHER_LIMITS.rainMm)),
    check(
      'site_weather_entries_events_valid',
      sql`${table.events} <@ ARRAY[${sql.raw(WEATHER_EVENTS.map((event) => `'${event}'`).join(', '))}]::text[]`,
    ),
    check(
      'site_weather_entries_reason_present',
      sql`length(btrim(${table.reason})) > 0 and length(${table.reason}) <= ${sql.raw(String(MAX_WEATHER_REASON_LENGTH))}`,
    ),
    tenantProjectScope(table.tenantId, table.projectId),
    pgPolicy('site_weather_live_reader', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: boundPartyIs(`'active', 'suspended'`),
    }),
    pgPolicy('site_weather_own_writer', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: sql`${table.ownerOrgId} = ${currentPartyOrgId} and ${boundPartyIs(`'active'`)}`,
    }),
  ],
).enableRLS();
