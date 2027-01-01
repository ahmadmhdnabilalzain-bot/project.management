/**
 * What waits on a request for information (design 02 §3.6): the company asked, while it is open;
 * the company that asked, to reply or to close. A due date exists only while an answer is awaited.
 */
import type { WorkKind } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import { and, eq, inArray, or, sql, type AnyColumn } from 'drizzle-orm';
import { locationNodes, rfis } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { exactInstant } from '../../../platform/http/cursor/instant-position.js';
import type { WorkQuery, WorkSource } from '../../platform/notifications/ports.js';
import { endOfDubaiDay } from '../submittals/domain/review-due.js';
import { placedWithin } from '../submittals/returned-work.js';
import { rfiAccess } from './rfi.access.js';
import type { RfiAccess, RfiAttributes } from './rfi.model.js';
import { toBeSentAgain } from './rfi.repository.js';
import { RFI_RECORD_TYPE } from './rfi.schema.js';

/** A suspension takes the right to act, not the right to read (RULINGS §31). */
function asActive({ suspended: _suspended, ...principal }: Principal): Principal {
  return principal;
}

const KIND_OF = {
  open: ['rfiAnswer', (access: RfiAccess, rfi: RfiAttributes) => access.mayRespond(rfi)],
  clarification_requested: ['rfiReply', (access, rfi) => access.mayEdit(rfi)],
  answered: ['rfiClose', (access, rfi) => access.mayClose(rfi)],
} as const satisfies Record<
  string,
  readonly [WorkKind, (access: RfiAccess, rfi: RfiAttributes) => boolean]
>;

/** The company asked has left: whatever the state, the next move is to ask another. */
const RESEND = [
  'rfiResend',
  (access: RfiAccess, rfi: RfiAttributes) => access.maySubmit(rfi),
] as const satisfies readonly [WorkKind, unknown];

/** Whose move a request is: the company asked while it is open, otherwise the company that asked. */
const holderOf = (row: { state: string; toBeSentAgain: unknown } & RfiRow): string =>
  row.state === 'open' && !row.toBeSentAgain ? row.addressedOrgId : row.ownerOrgId;

/** The requests that wait on someone; with `orgId`, only those that wait on that company. */
async function waitingRfis(
  tx: TenantTransaction,
  projectId: string,
  orgId: string | undefined,
  query: WorkQuery,
) {
  const day = sql<string | null>`case when ${rfis.state} = 'open' then ${rfis.dueOn} end`;
  const held = (column: AnyColumn) => (orgId === undefined ? undefined : eq(column, orgId));
  return tx
    .select({
      id: rfis.id,
      state: rfis.state,
      toBeSentAgain,
      createdAt: exactInstant(rfis.updatedAt),
      dueOn: day.as('waiting_due_on'),
      ownerOrgId: rfis.ownerOrgId,
      addressedOrgId: rfis.addressedOrgId,
      createdBy: rfis.createdBy,
      disciplineCode: rfis.disciplineCode,
      locationPath: locationNodes.path,
    })
    .from(rfis)
    .leftJoin(locationNodes, eq(locationNodes.id, rfis.locationNodeId))
    .where(
      and(
        eq(rfis.projectId, projectId),
        or(
          and(eq(rfis.state, 'open'), held(rfis.addressedOrgId)),
          and(inArray(rfis.state, ['clarification_requested', 'answered']), held(rfis.ownerOrgId)),
          and(toBeSentAgain, held(rfis.ownerOrgId)),
        ),
        placedWithin(day, rfis.id, query),
      ),
    )
    .orderBy(sql`${day} asc nulls last`, rfis.id)
    .limit(query.limit);
}

interface RfiRow {
  readonly ownerOrgId: string;
  readonly addressedOrgId: string;
}
type Found = Awaited<ReturnType<typeof waitingRfis>>[number];

const kindOf = (row: Found) =>
  row.toBeSentAgain ? RESEND : KIND_OF[row.state as keyof typeof KIND_OF];

function itemOf(row: Found, projectId: string) {
  return {
    id: row.id,
    projectId,
    recordType: RFI_RECORD_TYPE,
    recordId: row.id,
    kind: kindOf(row)[0],
    dueAt: row.dueOn === null ? null : endOfDubaiDay(row.dueOn).toISOString().replace('Z', '000Z'),
    createdAt: row.createdAt,
  };
}

export const rfiWork: WorkSource = {
  recordType: RFI_RECORD_TYPE,

  async waiting(tx, { principal, scope }, query) {
    const projectId = scope.projectId ?? '';
    const access = rfiAccess(asActive(principal), projectId);
    const rows = await waitingRfis(tx, projectId, principal.orgId, query);
    return rows.map((row) => ({
      ...itemOf(row, projectId),
      actionable: kindOf(row)[1](access, row),
    }));
  },

  async held(tx, { scope }, query) {
    const projectId = scope.projectId ?? '';
    const rows = await waitingRfis(tx, projectId, undefined, query);
    return rows.map((row) => ({
      ...itemOf(row, projectId),
      holderOrgIds: [holderOf(row)],
    }));
  },
};
