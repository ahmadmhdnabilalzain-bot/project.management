import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { SITE_TIME_ZONES } from './limits.js';

/** Site reporting settings of one project (design 03 section 2.3). Read with `dsr:view`, changed with `project:edit_site_settings`. */
export const DSR_GRANULARITIES = ['site', 'location'] as const;
/** The weather providers an installation can select. R1 ships only the one that fetches nothing. */
export const WEATHER_PROVIDER_KEYS = ['manual'] as const;

export const MAX_REPORTER_ORGS = 50;
const MAX_STATION_ID_LENGTH = 64;
const MAX_WORKING_DAYS = 30;

/** Wall-clock time on site, to the minute. */
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time as HH:MM');
const workingDays = z.int().min(0).max(MAX_WORKING_DAYS);
const stationId = z
  .string()
  .min(1)
  .max(MAX_STATION_ID_LENGTH)
  .regex(/^[A-Za-z0-9_.-]+$/, 'may hold letters, digits, ".", "_" and "-"');

const fields = {
  submitDueTime: localTime,
  overdueAlertTime: localTime,
  reviewWorkingDays: workingDays,
  countersignWorkingDays: workingDays,
  lockWorkingDays: workingDays,
  backfillWorkingDays: workingDays,
  geofenceBufferM: z.int().min(0).max(5_000),
  timeSkewMinutes: z.int().min(0).max(120),
  dsrGranularity: z.enum(DSR_GRANULARITIES),
  /** Organisations that must report each working day. Empty means the main contractor. */
  requiredReporterOrgIds: z.array(z.uuid()).max(MAX_REPORTER_ORGS),
  weatherProviderKey: z.enum(WEATHER_PROVIDER_KEYS),
  weatherStationId: moneyFreeText(stationId).nullable(),
  maxStationDistanceM: z.int().min(0).max(200_000),
};

export const siteSettingsSchema = z.object({
  projectId: z.uuid(),
  /** Days and times above are in this zone. Instants in responses are UTC. */
  timeZone: z.enum(SITE_TIME_ZONES),
  ...fields,
  weatherStationId: z.string().nullable(),
  /**
   * Whether the caller's company may change them: the host company and the client always, a
   * contractor only with one main contractor. The person needs `project:edit_site_settings` as well.
   */
  mayChange: z.boolean(),
  /** Why a contractor may not: the project has more than one main contractor. */
  severalMainContractors: z.boolean(),
  /** Also in the `ETag`; send it back in `If-Match`. */
  rowVersion: z.int().min(1),
});
export type SiteSettingsResponse = z.infer<typeof siteSettingsSchema>;

export const updateSiteSettingsRequestSchema = z
  .strictObject(fields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one setting is required');
export type UpdateSiteSettingsRequest = z.infer<typeof updateSiteSettingsRequestSchema>;

/** The names behind the companies of the settings and the typed weather. */
export const siteCompanyListSchema = z.object({
  items: z.array(
    z.object({
      organisationId: z.uuid(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      /** Takes part today with a login: only such a company can be set as a reporter. */
      canReport: z.boolean(),
    }),
  ),
});
export type SiteCompanyListResponse = z.infer<typeof siteCompanyListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const getSiteSettingsRoute = defineRoute({
  operationId: 'getSiteSettings',
  method: 'get',
  path: '/v1/projects/{projectId}/site-settings',
  summary: 'Site reporting settings of a project (the defaults until first saved)',
  tags: ['site'],
  responses: {
    200: { description: 'The settings.', schema: siteSettingsSchema },
    404: problem('No such project for this caller.'),
  },
});

export const listSiteCompaniesRoute = defineRoute({
  operationId: 'listSiteCompanies',
  method: 'get',
  path: '/v1/projects/{projectId}/site-companies',
  summary: 'The companies of a project that type site facts, with their names',
  tags: ['site'],
  responses: {
    200: { description: 'The companies, by name.', schema: siteCompanyListSchema },
    404: problem('No such project for this caller.'),
  },
});

export const getEditableSiteSettingsRoute = defineRoute({
  operationId: 'getEditableSiteSettings',
  method: 'get',
  path: '/v1/projects/{projectId}/site-settings/editable',
  summary: 'The settings and their ETag, for whoever may change them',
  tags: ['site'],
  responses: {
    200: { description: 'The settings.', schema: siteSettingsSchema },
    403: problem('The caller may not change the settings.'),
    404: problem('No such project for this caller.'),
  },
});

export const updateSiteSettingsRoute = defineRoute({
  operationId: 'updateSiteSettings',
  method: 'patch',
  path: '/v1/projects/{projectId}/site-settings',
  summary: 'Change site reporting settings',
  tags: ['site'],
  responses: {
    200: { description: 'The settings after the change.', schema: siteSettingsSchema },
    404: problem('No such project for this caller.'),
    409: problem('STALE_VERSION: If-Match is no longer current.'),
    422: problem('REFERENCE_INVALID: a reporting organisation is not on the project.'),
    428: problem('PRECONDITION_REQUIRED: no If-Match header.'),
  },
});
