import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  getEditableSiteSettingsRoute,
  getSiteSettingsRoute,
  listWeatherEntriesQuerySchema,
  listWeatherEntriesRoute,
  type ListWeatherEntriesQuery,
  putWeatherEntryRequestSchema,
  putWeatherEntryRoute,
  type PutWeatherEntryRequest,
  type WeatherEntryListResponse,
  type WeatherEntryResponse,
  type WeatherEvent,
  listWeatherQuerySchema,
  listWeatherRoute,
  type ListWeatherQuery,
  PROBLEM_CODES,
  type SiteSettingsResponse,
  updateSiteSettingsRequestSchema,
  updateSiteSettingsRoute,
  type UpdateSiteSettingsRequest,
  type WeatherObservationListResponse,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { SiteSettingsService, type SiteCaller } from './site-settings.service.js';
import { siteSettingsResource, weatherEntryResource, weatherResource } from './site.resource.js';
import type { ListedEntry } from './weather/weather-entry.repository.js';
import { WeatherEntryService } from './weather/weather-entry.service.js';
import type { StoredReading } from './weather/weather.repository.js';
import { WeatherService } from './weather/weather.service.js';

const projectPipe = new ZodValidationPipe(z.uuid());

function principalOf(request: FastifyRequest): Principal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

function callerOf(request: FastifyRequest): SiteCaller {
  const principal = principalOf(request);
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
    administrator: principal.assignments.some(({ roleId }) => roleId === 'tenant_admin'),
  };
}

const toEntryResponse = (entry: ListedEntry) => ({
  date: entry.siteDate,
  organisationId: entry.ownerOrgId,
  basis: 'manual' as const,
  temperatureMinC: entry.temperatureMinC,
  temperatureMaxC: entry.temperatureMaxC,
  humidityMaxPct: entry.humidityMaxPct,
  windMaxKmh: entry.windMaxKmh,
  rainMm: entry.rainMm,
  events: entry.events as WeatherEvent[],
  reason: entry.reason,
  rowVersion: entry.revision,
  superseded: entry.superseded,
  recordedBy: entry.recordedBy,
  recordedAt: entry.recordedAt.toISOString(),
});

const toResponse = ({
  observedAt,
  fetchedAt,
  events,
  timeZone: _zone,
  ...reading
}: StoredReading) => ({
  ...reading,
  events: [...events],
  observedAt: observedAt.toISOString(),
  fetchedAt: fetchedAt.toISOString(),
});

/** HTTP transport: identify the caller, parse input, call the service, shape output. */
@Controller()
export class SiteController {
  constructor(
    @Inject(SiteSettingsService) private readonly settings: SiteSettingsService,
    @Inject(WeatherService) private readonly weather: WeatherService,
    @Inject(WeatherEntryService) private readonly entries: WeatherEntryService,
  ) {}

  @Route(getSiteSettingsRoute)
  @RequirePermission('dsr:view', siteSettingsResource)
  async getSettings(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<SiteSettingsResponse> {
    const settings = await this.settings.get(callerOf(request), projectId);
    reply.header('etag', formatRowVersionEtag(settings.rowVersion));
    return settings;
  }

  /**
   * The same settings for whoever may change them: not every holder of `project:edit` also holds
   * `dsr:view` (the administrator does not), and a change needs the current ETag.
   */
  @Route(getEditableSiteSettingsRoute)
  @RequirePermission('project:edit', siteSettingsResource)
  async getEditableSettings(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<SiteSettingsResponse> {
    return this.getSettings(request, reply, projectId);
  }

  @Route(updateSiteSettingsRoute)
  @RequirePermission('project:edit', siteSettingsResource)
  async updateSettings(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateSiteSettingsRequestSchema)) body: UpdateSiteSettingsRequest,
  ): Promise<SiteSettingsResponse> {
    const settings = await this.settings.update(
      callerOf(request),
      projectId,
      parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(settings.rowVersion));
    return settings;
  }

  @Route(listWeatherRoute)
  @RequirePermission('dsr:view', weatherResource)
  async listWeather(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listWeatherQuerySchema)) query: ListWeatherQuery,
  ): Promise<WeatherObservationListResponse> {
    const page = await this.weather.list(callerOf(request), projectId, query);
    return {
      ...page,
      items: page.items.map(toResponse),
      daysWithoutReadings: [...page.daysWithoutReadings],
    };
  }

  @Route(listWeatherEntriesRoute)
  @RequirePermission('dsr:view', weatherEntryResource)
  async listEntries(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Query(new ZodValidationPipe(listWeatherEntriesQuerySchema)) query: ListWeatherEntriesQuery,
  ): Promise<WeatherEntryListResponse> {
    const list = await this.entries.list(callerOf(request), projectId, query);
    return {
      timeZone: list.timeZone,
      items: list.items.map(toEntryResponse),
      daysWithoutEntries: [...list.daysWithoutEntries],
    };
  }

  @Route(putWeatherEntryRoute)
  @RequirePermission('dsr:edit', weatherEntryResource)
  async putEntry(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Param('date', new ZodValidationPipe(z.iso.date())) date: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putWeatherEntryRequestSchema)) body: PutWeatherEntryRequest,
  ): Promise<WeatherEntryResponse> {
    const entry = await this.entries.put(
      principalOf(request),
      projectId,
      date,
      // A first entry has no version to send.
      ifMatch === undefined ? undefined : parseIfMatch(ifMatch),
      body,
    );
    reply.header('etag', formatRowVersionEtag(entry.revision));
    return toEntryResponse({ ...entry, superseded: false });
  }
}
