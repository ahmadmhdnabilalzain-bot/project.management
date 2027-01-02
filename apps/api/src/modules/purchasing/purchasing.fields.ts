/** The shapes of the values a purchasing request carries. */
import { z } from 'zod';

export const printable = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value), 'must not contain control characters');
export const note = z.string().trim().min(1).max(1000);
/** Up to three decimals, as the database holds it. */
export const quantity = z
  .string()
  .regex(/^(?!0+(\.0+)?$)\d{1,12}(\.\d{1,3})?$/, 'must be a positive number, 3 decimals at most');
export const unitPriceMinor = z.number().int().min(0).max(100_000_000_000);
