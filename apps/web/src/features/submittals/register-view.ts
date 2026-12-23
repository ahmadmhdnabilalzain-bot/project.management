import { z } from 'zod';
import { MAX_SEARCH_LENGTH } from '../document-control/register-filters';

/** The register's view lives in the address. No `view` means what waits for the caller's company. */
const viewSchema = z.object({
  /** `late`: everything whose review is past its date. */
  view: z.enum(['all', 'late']).optional().catch(undefined),
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

/** Anything in the address that is not one of these is ignored, not sent to the server. */
export function readView(search: unknown): RegisterView {
  const parsed = viewSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}
