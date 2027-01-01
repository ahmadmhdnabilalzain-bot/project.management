import { CONTRACT_KINDS } from '@pm/contracts';
import { z } from 'zod';

export const MAX_SEARCH_LENGTH = 100;

/** The filters live in the address, so a view can be bookmarked and sent. */
const viewSchema = z.object({
  q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH).optional().catch(undefined),
  kind: z.enum(CONTRACT_KINDS).optional().catch(undefined),
  /** A participant of the project. */
  company: z.uuid().optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

/** Anything in the address that is not a filter value is ignored. */
export function readView(search: unknown): RegisterView {
  const parsed = viewSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}

export const isNarrowed = ({ q, kind, company }: RegisterView): boolean =>
  q !== undefined || kind !== undefined || company !== undefined;
