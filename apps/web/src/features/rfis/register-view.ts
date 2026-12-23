import { z } from 'zod';

/** The register's view lives in the address. No `view` means what waits for the caller's company. */
const viewSchema = z.object({ view: z.enum(['all', 'late']).optional().catch(undefined) });
export type RegisterView = z.infer<typeof viewSchema>;

export function readView(search: unknown): RegisterView {
  const view = viewSchema.safeParse(search).data?.view;
  return view === undefined ? {} : { view };
}
