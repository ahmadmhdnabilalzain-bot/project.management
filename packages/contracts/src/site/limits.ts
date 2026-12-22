/**
 * Plausible ranges of a site's weather, in the units the field names carry. A reading outside
 * them is a broken sensor or provider, not weather. The database checks repeat these bounds.
 */
export const WEATHER_LIMITS = {
  temperatureC: { min: -20, max: 65 },
  heatIndexC: { min: -20, max: 90 },
  humidityPct: { min: 0, max: 100 },
  windSpeedKmh: { min: 0, max: 300 },
  visibilityM: { min: 0, max: 100_000 },
  rainMm: { min: 0, max: 500 },
  distanceToSiteM: { min: 0, max: 500_000 },
} as const;

export const WEATHER_EVENTS = ['rain', 'sandstorm', 'fog', 'thunderstorm'] as const;
export type WeatherEvent = (typeof WEATHER_EVENTS)[number];

/** The data a demo installation invents. Refused in a production installation. */
export const DEMO_WEATHER_SOURCE = 'demo_synthetic';

/** UAE sites only. A second zone is added here and in the column check together. */
export const SITE_TIME_ZONES = ['Asia/Dubai'] as const;
export type SiteTimeZone = (typeof SITE_TIME_ZONES)[number];
