import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { SITE_TIME_ZONES, WEATHER_EVENTS } from './limits.js';

/** Weather readings of a project's station (design 03 section 3.2.1). Provider data only. */
export const MAX_WEATHER_PERIOD_DAYS = 31;
export const DEFAULT_WEATHER_LIMIT = 200;
export const MAX_WEATHER_LIMIT = 500;

const MS_PER_DAY = 86_400_000;
const periodDays = (from: string, to: string): number =>
  (Date.parse(to) - Date.parse(from)) / MS_PER_DAY + 1;

/** Both days included, `from` first, and no longer than one page of days. */
export const weatherPeriodRules = <T extends z.ZodType<{ from: string; to: string }>>(
  schema: T,
): T =>
  schema
    .refine(({ from, to }) => periodDays(from, to) >= 1, {
      error: 'must not be before from',
      path: ['to'],
    })
    .refine(({ from, to }) => periodDays(from, to) <= MAX_WEATHER_PERIOD_DAYS, {
      error: `the period may span at most ${String(MAX_WEATHER_PERIOD_DAYS)} days`,
      path: ['to'],
    });

export const listWeatherQuerySchema = weatherPeriodRules(
  z.strictObject({
    /** Calendar days in the project's time zone, both included. */
    from: z.iso.date(),
    to: z.iso.date(),
    limit: z.coerce.number().int().min(1).max(MAX_WEATHER_LIMIT).default(DEFAULT_WEATHER_LIMIT),
    cursor: z.string().min(1).max(200).optional(),
    /** Also return the values a provider later corrected. */
    includeSuperseded: z.stringbool().default(false),
  }),
);
export type ListWeatherQuery = z.infer<typeof listWeatherQuerySchema>;

export const weatherObservationSchema = z.object({
  id: z.uuid(),
  /** UTC instant of the reading. */
  observedAt: z.iso.datetime(),
  source: z.string(),
  stationId: z.string(),
  /** 1 for the first value; a correction of the same reading adds one. */
  revision: z.int().min(1),
  superseded: z.boolean(),
  distanceToSiteM: z.int(),
  /** A measure the source did not report is null, never zero. */
  temperatureC: z.number().nullable(),
  humidityPct: z.number().nullable(),
  heatIndexC: z.number().nullable(),
  heatIndexFormulaVersion: z.string().nullable(),
  windSpeedKmh: z.number().nullable(),
  visibilityM: z.int().nullable(),
  rainMm: z.number().nullable(),
  events: z.array(z.enum(WEATHER_EVENTS)),
  fetchedAt: z.iso.datetime(),
});
export type WeatherObservationResponse = z.infer<typeof weatherObservationSchema>;

export const weatherObservationListSchema = z.object({
  timeZone: z.enum(SITE_TIME_ZONES),
  items: z.array(weatherObservationSchema),
  /** Days of the whole period, up to today on site, for which nothing was received. */
  daysWithoutReadings: z.array(z.iso.date()),
  nextCursor: z.string().nullable(),
});
export type WeatherObservationListResponse = z.infer<typeof weatherObservationListSchema>;

export const listWeatherRoute = defineRoute({
  operationId: 'listWeatherObservations',
  method: 'get',
  path: '/v1/projects/{projectId}/weather-observations',
  summary: 'Weather readings of a project for a period of up to 31 days, oldest first',
  tags: ['site'],
  responses: {
    200: { description: 'The readings.', schema: weatherObservationListSchema },
    404: {
      description: 'No such project for this caller.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
  },
});
