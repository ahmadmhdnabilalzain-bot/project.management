import { SUBMITTAL_STATES } from '@pm/contracts';
import { z } from 'zod';
import { MAX_SEARCH_LENGTH } from '../document-control/register-filters';

const isState = (value: string) => (SUBMITTAL_STATES as readonly string[]).includes(value);

/** The register's view lives in the address. No `view` means what waits for the caller's company. */
const viewSchema = z.object({
  /** `late`: everything whose review is past its date. */
  view: z.enum(['all', 'late']).optional().catch(undefined),
  /** A location: its records and those of everything under it. */
  location: z.uuid().optional().catch(undefined),
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional().catch(undefined),
  /** One state or several, comma separated; only the list of everything takes it. */
  state: z
    .string()
    .refine((value) => value.split(',').every(isState))
    .optional()
    .catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

/** Anything in the address that is not one of these is ignored, not sent to the server. */
export function readView(search: unknown): RegisterView {
  const parsed = viewSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}
