/** One line of weather a day, from the readings and what the site engineer typed. */
import type { WeatherSeed } from '../data';

export interface WeatherDay {
  readonly day: number;
  readonly temperature: number;
  readonly humidity: number;
  readonly wind: number;
  readonly visibility: number;
  readonly events: readonly ('rain' | 'sandstorm' | 'fog' | 'thunderstorm')[];
}

export function weatherDays(seed: WeatherSeed): WeatherDay[] {
  const days = [...new Set(seed.observations.map((o) => o.day))].sort((a, b) => a - b);
  return days.map((day) => {
    const readings = seed.observations.filter((o) => o.day === day);
    const typed = seed.manual_entries.filter((e) => e.day === day);
    const most = (values: readonly number[]) => Math.max(...values);
    return {
      day,
      temperature: most([
        ...readings.map((r) => r.temperature_c),
        ...typed.map((e) => e.temperature_max_c),
      ]),
      humidity: most(readings.map((r) => r.humidity_pct)),
      wind: most([...readings.map((r) => r.wind_speed_kmh), ...typed.map((e) => e.wind_max_kmh)]),
      visibility: Math.min(...readings.map((r) => r.visibility_m)),
      events: [...new Set(readings.flatMap((r) => r.events))],
    };
  });
}

/** The events of a day, with a strong wind named from its speed. */
export const conditions = (day: WeatherDay) => [
  ...day.events,
  ...(day.wind >= 40 ? (['windy'] as const) : []),
];
