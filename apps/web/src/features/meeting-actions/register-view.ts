import type { ListMeetingActionsQuery } from '@pm/contracts';
import { z } from 'zod';

/** The tab lives in the address; no `view` is what the caller's company has to do. */
const viewSchema = z.object({
  view: z.enum(['check', 'flagged', 'all']).optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;
export type Tab = RegisterView['view'];

export const readView = (search: unknown): RegisterView => viewSchema.safeParse(search).data ?? {};

/** What each tab asks the server for. */
export const FILTERS = {
  do: { side: 'do', open: 'true' },
  check: { side: 'check', open: 'true' },
  flagged: { flagged: 'true' },
  all: {},
} as const satisfies Record<
  NonNullable<Tab> | 'do',
  Partial<Record<keyof ListMeetingActionsQuery, string>>
>;
