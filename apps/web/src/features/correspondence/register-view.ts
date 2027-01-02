import { CORRESPONDENCE_KINDS, CORRESPONDENCE_STATES } from '@pm/contracts';
import { z } from 'zod';

const EFFECTS = ['cost', 'time'] as const;

/**
 * The log's view lives in the address. No `view` means what waits for the caller's company; the
 * whole log can be narrowed by kind, state and effect.
 */
const viewSchema = z.object({
  view: z.enum(['all', 'late']).optional().catch(undefined),
  kind: z.enum(CORRESPONDENCE_KINDS).optional().catch(undefined),
  state: z.enum(CORRESPONDENCE_STATES).optional().catch(undefined),
  effect: z.enum(EFFECTS).optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

export function readView(search: unknown): RegisterView {
  const { view, ...filters } = viewSchema.safeParse(search).data ?? {};
  if (view === undefined) return {};
  if (view !== 'all') return { view };
  // Only what was chosen goes into the address.
  const chosen = Object.entries(filters).filter(([, value]) => value !== undefined);
  return { view, ...Object.fromEntries(chosen) };
}

export const isNarrowed = ({ kind, state, effect }: RegisterView): boolean =>
  kind !== undefined || state !== undefined || effect !== undefined;
