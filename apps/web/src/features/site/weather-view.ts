import { z } from 'zod';
import type { Limits } from './days';

const limit = z.coerce.number().min(0).max(1_000).optional().catch(undefined);

/** The month and the reader's own limits live in the address, so a view can be sent on. */
const viewSchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
  heat: limit,
  wind: limit,
  rain: limit,
  dust: z.boolean().optional().catch(undefined),
});
export type WeatherView = z.infer<typeof viewSchema>;

export function readWeatherView(search: unknown): WeatherView {
  const parsed = viewSchema.safeParse(search);
  return Object.fromEntries(
    Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined),
  );
}

export const limitsOf = ({ heat, wind, rain, dust }: WeatherView): Limits => ({
  heat,
  wind,
  rain,
  dust,
});
