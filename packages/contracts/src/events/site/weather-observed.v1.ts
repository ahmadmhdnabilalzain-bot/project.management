import { z } from 'zod';
import { SITE_TIME_ZONES, WEATHER_EVENTS, WEATHER_LIMITS } from '../../site/limits.js';
import { defineEventContract } from '../contract.js';

const bounded = ({ min, max }: { readonly min: number; readonly max: number }) =>
  z.number().min(min).max(max).meta({ sensitivity: 'S0' });

/**
 * E-19 `weather.observed.v1`: a reading was stored, the first time or as a provider's correction
 * (`revision` above 1). The design also names the site's coordinates; projects hold none yet, so
 * they join the payload with that data.
 */
export const weatherObservedV1 = defineEventContract({
  type: 'weather.observed.v1',
  aggregateType: 'weather_observation',
  payload: z.strictObject({
    observed_at: z.iso.datetime().meta({ sensitivity: 'S0' }),
    time_zone: z.enum(SITE_TIME_ZONES).meta({ sensitivity: 'S0' }),
    source: z.string().max(40).meta({ sensitivity: 'S0' }),
    station_id: z.string().max(64).meta({ sensitivity: 'S0' }),
    revision: z.int().min(1).meta({ sensitivity: 'S0' }),
    temperature_c: bounded(WEATHER_LIMITS.temperatureC).nullable(),
    humidity_pct: bounded(WEATHER_LIMITS.humidityPct).nullable(),
    heat_index_c: bounded(WEATHER_LIMITS.heatIndexC).nullable(),
    heat_index_formula_version: z.string().max(40).nullable().meta({ sensitivity: 'S0' }),
    rain_mm: bounded(WEATHER_LIMITS.rainMm).nullable(),
    events: z.array(z.enum(WEATHER_EVENTS)).max(WEATHER_EVENTS.length).meta({ sensitivity: 'S0' }),
  }),
});
