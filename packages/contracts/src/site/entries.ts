import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../routes.js';
import { SITE_TIME_ZONES, WEATHER_EVENTS, WEATHER_LIMITS } from './limits.js';
import { MAX_WEATHER_PERIOD_DAYS, weatherPeriodRules } from './weather.js';

/**
 * Weather a person typed for one site day (design 03 section 3.2.1). Always shown as manual
 * weather, never mixed with station readings, and always with the reason it was typed.
 */
export const MAX_WEATHER_REASON_LENGTH = 500;

const measure = ({ min, max }: { readonly min: number; readonly max: number }) =>
  z.number().min(min).max(max).multipleOf(0.1).nullable().default(null);

const measures = {
  temperatureMinC: measure(WEATHER_LIMITS.temperatureC),
  temperatureMaxC: measure(WEATHER_LIMITS.temperatureC),
  humidityMaxPct: measure(WEATHER_LIMITS.humidityPct),
  windMaxKmh: measure(WEATHER_LIMITS.windSpeedKmh),
  rainMm: measure(WEATHER_LIMITS.rainMm),
  events: z
    .array(z.enum(WEATHER_EVENTS))
    .refine((events) => new Set(events).size === events.length, 'must not repeat an event')
    .default([]),
};

export const putWeatherEntryRequestSchema = z
  .strictObject({
    ...measures,
    reason: moneyFreeText(z.string().trim().min(1).max(MAX_WEATHER_REASON_LENGTH)),
  })
  .refine(
    ({ reason: _reason, events, ...values }) =>
      events.length > 0 || Object.values(values).some((value) => value !== null),
    'at least one measure or event is required',
  )
  .refine(
    ({ temperatureMinC: min, temperatureMaxC: max }) => min === null || max === null || min <= max,
    { error: 'must not be above temperatureMaxC', path: ['temperatureMinC'] },
  );
export type PutWeatherEntryRequest = z.infer<typeof putWeatherEntryRequestSchema>;

export const weatherEntrySchema = z.object({
  /** The calendar day on site, in the project's time zone. */
  date: z.iso.date(),
  /** The reporting organisation that typed it. Each keeps its own entry. */
  organisationId: z.uuid(),
  /** Every typed entry is shown as manual weather. */
  basis: z.literal('manual'),
  temperatureMinC: z.number().nullable(),
  temperatureMaxC: z.number().nullable(),
  humidityMaxPct: z.number().nullable(),
  windMaxKmh: z.number().nullable(),
  rainMm: z.number().nullable(),
  events: z.array(z.enum(WEATHER_EVENTS)),
  reason: z.string(),
  /** 1 for the first entry of the day; each correction adds one. Also in the `ETag`. */
  rowVersion: z.int().min(1),
  superseded: z.boolean(),
  recordedBy: z.uuid(),
  recordedAt: z.iso.datetime(),
});
export type WeatherEntryResponse = z.infer<typeof weatherEntrySchema>;

export const listWeatherEntriesQuerySchema = weatherPeriodRules(
  z.strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    /** Also return the entries that were later corrected. */
    includeSuperseded: z.stringbool().default(false),
  }),
);
export type ListWeatherEntriesQuery = z.infer<typeof listWeatherEntriesQuerySchema>;

export const weatherEntryListSchema = z.object({
  timeZone: z.enum(SITE_TIME_ZONES),
  items: z.array(weatherEntrySchema),
  /** Days of the period, up to today on site, that nobody typed. */
  daysWithoutEntries: z.array(z.iso.date()),
});
export type WeatherEntryListResponse = z.infer<typeof weatherEntryListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const listWeatherEntriesRoute = defineRoute({
  operationId: 'listWeatherEntries',
  method: 'get',
  path: '/v1/projects/{projectId}/weather-entries',
  summary: `Weather typed on site for a period of up to ${String(MAX_WEATHER_PERIOD_DAYS)} days`,
  tags: ['site'],
  responses: {
    200: { description: 'The entries, oldest day first.', schema: weatherEntryListSchema },
    404: problem('No such project for this caller.'),
  },
});

export const putWeatherEntryRoute = defineRoute({
  operationId: 'putWeatherEntry',
  method: 'put',
  path: '/v1/projects/{projectId}/weather-entries/{date}',
  summary: "Record or correct the caller's organisation's weather for one site day",
  tags: ['site'],
  responses: {
    200: { description: 'The entry as it now stands.', schema: weatherEntrySchema },
    403: problem('The organisation does not report for this project, or may only read it.'),
    404: problem('No such project for this caller.'),
    409: problem('STALE_VERSION: the entry changed since it was read.'),
    422: problem('MONEY_IN_TEXT: the reason holds an amount.'),
    428: problem('A correction needs `If-Match`.'),
  },
});
