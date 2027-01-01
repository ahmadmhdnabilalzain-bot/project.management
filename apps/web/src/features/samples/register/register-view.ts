import { APPROVED_SAMPLE_STATUSES } from '@pm/contracts';
import { z } from 'zod';

/** What the register is narrowed to; it lives in the address. No status means current. */
const viewSchema = z.object({
  status: z.enum(APPROVED_SAMPLE_STATUSES).optional().catch(undefined),
  q: z.string().min(2).max(100).optional().catch(undefined),
  place: z.uuid().optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

export function readView(search: unknown): RegisterView {
  const { status, q, place } = viewSchema.safeParse(search).data ?? {};
  return {
    ...(status === undefined || status === 'current' ? {} : { status }),
    ...(q === undefined ? {} : { q }),
    ...(place === undefined ? {} : { place }),
  };
}
