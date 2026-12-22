import type { ListWeatherEntriesQuery, PutWeatherEntryRequest, SiteTimeZone } from '@pm/contracts';
import { decide, type Principal } from '@pm/policy';
import type { PinoLogger } from 'nestjs-pino';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import {
  assertRowVersionMatches,
  PreconditionRequiredError,
  StaleVersionError,
} from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import { assertMayWrite, assertTakesPart } from '../site-access.js';
import type { SiteSettingsRepository } from '../site-settings.repository.js';
import type { SiteCaller } from '../site-settings.service.js';
import {
  NotReportingOrganisationError,
  ProjectNotFoundError,
  WeatherEntryForbiddenError,
} from '../site.errors.js';
import { weatherEntryContext } from '../site.resource.js';
import { daysWithoutReadings, siteDate } from './weather-days.js';
import type {
  ListedEntry,
  WeatherEntryRepository,
  WeatherEntryRow,
} from './weather-entry.repository.js';

export interface EntryList {
  readonly timeZone: SiteTimeZone;
  readonly items: readonly ListedEntry[];
  readonly daysWithoutEntries: readonly string[];
}

/** Far above a month of days, reporting organisations and corrections; more is refused. */
const MAX_LISTED_ENTRIES = 5_000;

const MEASURES = [
  'temperatureMinC',
  'temperatureMaxC',
  'humidityMaxPct',
  'windMaxKmh',
  'rainMm',
] as const;

const sorted = (events: readonly string[]): string => [...events].sort().join();

const saysTheSame = (stored: WeatherEntryRow, typed: PutWeatherEntryRequest): boolean =>
  MEASURES.every((measure) => stored[measure] === typed[measure]) &&
  sorted(stored.events) === sorted(typed.events) &&
  stored.reason === typed.reason;

/**
 * Weather typed by a person (design 03 section 3.2.1). A correction is a new revision, so what was
 * first recorded stays readable: it can be evidence in a delay claim.
 */
export class WeatherEntryService {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly entries: WeatherEntryRepository,
    private readonly settings: Pick<
      SiteSettingsRepository,
      'find' | 'projectExists' | 'eligibleReporters'
    >,
    private readonly audit: Pick<AuditWriter, 'record'>,
    private readonly logger: Pick<PinoLogger, 'info'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Records or corrects the caller's organisation's weather for one day. Repeating the stored
   * values changes nothing. Changing them needs the current version.
   */
  async put(
    principal: Principal,
    projectId: string,
    date: string,
    expectedVersion: number | undefined,
    typed: PutWeatherEntryRequest,
  ): Promise<WeatherEntryRow> {
    const { tenantId, orgId, userId } = principal;
    const scope = { tenantId, projectId, partyOrgId: orgId };
    const { entry, changed } = await this.database.withScope(scope, async (tx) => {
      if (!(await this.settings.projectExists(tx, projectId))) {
        throw new ProjectNotFoundError();
      }
      const participation = await assertMayWrite(tx, projectId, orgId);
      const { requiredReporterOrgIds, timeZone } = await this.settings.find(tx, projectId);
      // A listed company that has since left does not count. With none left, the default applies.
      const listed = await this.settings.eligibleReporters(tx, projectId, requiredReporterOrgIds);
      const reports = listed.length === 0 ? participation.mainContractor : listed.includes(orgId);
      if (!reports) {
        throw new NotReportingOrganisationError();
      }
      if (date > siteDate(this.now(), timeZone)) {
        throw new RequestValidationError([
          { path: 'params.date', message: 'must not be after today on site' },
        ]);
      }
      await this.entries.lockDay(tx, projectId, orgId, date);
      const stored = await this.entries.latest(tx, projectId, orgId, date);
      if (stored !== undefined) {
        // The guard judged a new record of the caller's; a stored one has its own author (A5).
        const resource = weatherEntryContext(principal, projectId, stored.recordedBy);
        if (decide({ principal, permission: 'dsr:edit', resource }).effect !== 'allow') {
          throw new WeatherEntryForbiddenError();
        }
        if (saysTheSame(stored, typed)) return { entry: stored, changed: false };
        if (expectedVersion === undefined) throw new PreconditionRequiredError();
        assertRowVersionMatches(expectedVersion, stored.revision);
      } else if (expectedVersion !== undefined) {
        // The caller thinks they are correcting an entry that is not there.
        throw new StaleVersionError(expectedVersion, 0);
      }
      const entry = await this.entries.insert(tx, {
        ...typed,
        tenantId,
        projectId,
        ownerOrgId: orgId,
        siteDate: date,
        timeZone,
        revision: (stored?.revision ?? 0) + 1,
        recordedBy: userId,
      });
      await this.audit.record(tx, {
        actorType: 'user',
        actorId: userId,
        action: 'weather_entry.record',
        recordType: 'site_weather_entry',
        recordId: entry.id,
        ...(stored === undefined ? {} : { before: stored }),
        after: entry,
      });
      return { entry, changed: true };
    });
    if (changed) {
      this.logger.info({ projectId, date, revision: entry.revision }, 'Manual weather recorded');
    }
    return entry;
  }

  async list(
    caller: SiteCaller,
    projectId: string,
    query: ListWeatherEntriesQuery,
  ): Promise<EntryList> {
    const scope = { tenantId: caller.tenantId, projectId, partyOrgId: caller.orgId };
    return this.database.withScope(scope, async (tx) => {
      if (!(await this.settings.projectExists(tx, projectId))) {
        throw new ProjectNotFoundError();
      }
      await assertTakesPart(tx, projectId, caller.orgId);
      const { timeZone } = await this.settings.find(tx, projectId);
      const items = await this.entries.list(tx, projectId, query, {
        includeSuperseded: query.includeSuperseded,
        limit: MAX_LISTED_ENTRIES + 1,
      });
      if (items.length > MAX_LISTED_ENTRIES) {
        // Never answer from part of the record.
        throw new RangeError('The period holds too many weather entries for one answer.');
      }
      const present = items.map((item) => item.siteDate);
      return {
        timeZone,
        items,
        daysWithoutEntries: daysWithoutReadings(query, siteDate(this.now(), timeZone), present),
      };
    });
  }
}
