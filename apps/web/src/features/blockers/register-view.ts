import { BLOCKER_STATUSES } from '@pm/contracts';
import { z } from 'zod';

/** The register's filters live in the address, so a filtered list can be sent to someone. */
const viewSchema = z.object({
  /** Absent: the open ones, which is what a person asks about first. */
  status: z
    .enum([...BLOCKER_STATUSES, 'all'])
    .optional()
    .catch(undefined),
  /** `us`, `them` (holding up us), or one company that must act. */
  who: z
    .union([z.enum(['us', 'them']), z.uuid()])
    .optional()
    .catch(undefined),
  trade: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,32}$/)
    .optional()
    .catch(undefined),
  place: z.uuid().optional().catch(undefined),
  activity: z.uuid().optional().catch(undefined),
  late: z.boolean().optional().catch(undefined),
});
export type RegisterView = z.infer<typeof viewSchema>;

/** Anything in the address that is not one of these is ignored, not sent to the server. */
export function readView(search: unknown): RegisterView {
  const parsed = viewSchema.safeParse(search);
  const entries = Object.entries(parsed.data ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(entries);
}

/** The view as the list route takes it. */
export function listQuery({ status, who, trade, place, activity, late }: RegisterView) {
  const isCompany = who !== undefined && who !== 'us' && who !== 'them';
  return {
    status: status === 'all' ? undefined : (status ?? 'open'),
    role: who === 'us' ? 'blocking' : who === 'them' ? 'blocked' : undefined,
    blockingOrgId: isCompany ? who : undefined,
    discipline: trade,
    locationId: place,
    wbsNodeId: activity,
    late: late ? 'true' : undefined,
  };
}
