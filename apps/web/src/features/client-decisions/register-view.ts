import { DECISION_STATES } from '@pm/contracts';
import { z } from 'zod';

/**
 * The register's view lives in the address. No `view` means what the caller's company has to
 * decide; the whole register can be narrowed to one state.
 */
const viewSchema = z.object({
  view: z.enum(['all', 'late']).optional().catch(undefined),
  state: z.enum(DECISION_STATES).optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

export function readView(search: unknown): RegisterView {
  const { view, state } = viewSchema.safeParse(search).data ?? {};
  if (view === undefined) return {};
  return view === 'all' && state !== undefined ? { view, state } : { view };
}
