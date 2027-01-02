/**
 * A submittal sent back is work of the company that sent it (design 02 §3.3): those of its people
 * who may resubmit see it in My Work until a new revision is sent or the record is withdrawn.
 */
import type { Principal } from '@pm/policy';
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import {
  locationNodes,
  submittalRevisions,
  submittals,
} from '../../../platform/database/schema/index.js';
import { exactInstant } from '../../../platform/http/cursor/instant-position.js';
import type { WorkQuery, WorkSource } from '../../platform/notifications/ports.js';
import { currentDue } from './dates/current-date.js';
import { endOfDubaiDay } from './domain/review-due.js';
import { submittalAccess } from './submittal.access.js';
import { sentBackTo } from './submittal.repository.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';

/**
 * Who would resubmit if the company were not suspended. A suspension takes the right to act and not
 * the right to read (RULINGS §31), and My Work is a reading: what waits stays in sight, as an open
 * review step does. The command itself still answers 403.
 */
function asActive({ suspended: _suspended, ...principal }: Principal): Principal {
  return principal;
}

/** The end of the day in the UAE, written as every due instant of My Work is. */
const dueInstant = (day: string): string => endOfDubaiDay(day).toISOString().replace('Z', '000Z');

/**
 * The part of the order of My Work that a resubmission date decides, over the date itself: the end
 * of a day in the UAE sorts as the day does.
 */
export function placedWithin(
  day: SQL<string | null> | SQL.Aliased<string | null> | AnyColumn,
  id: AnyColumn | SQL.Aliased<string>,
  { after, dueBy }: Pick<WorkQuery, 'after' | 'dueBy'>,
): SQL | undefined {
  const instant = sql`((${day} + time '23:59:59') at time zone 'Asia/Dubai')`;
  const due = dueBy === undefined ? undefined : sql`${instant} <= ${dueBy}::timestamptz`;
  if (after === undefined) return due;
  if (after.dueAt === null) return and(due, sql`${day} is null and ${id} > ${after.id}`);
  const at = sql`${after.dueAt}::timestamptz`;
  return and(
    due,
    sql`(${day} is null or ${instant} > ${at} or (${instant} = ${at} and ${id} > ${after.id}))`,
  );
}

export const returnedSubmittals: WorkSource = {
  recordType: SUBMITTAL_RECORD_TYPE,

  async waiting(tx, { principal, scope }, query) {
    const projectId = scope.projectId ?? '';
    const sent = tx
      .selectDistinctOn([submittalRevisions.submittalId])
      .from(submittalRevisions)
      .where(
        and(
          eq(submittalRevisions.projectId, projectId),
          notInArray(submittalRevisions.state, ['draft', 'discarded']),
        ),
      )
      .orderBy(submittalRevisions.submittalId, desc(submittalRevisions.revisionNo))
      .as('sent');
    const ownAndSentBack = and(
      eq(submittals.projectId, projectId),
      isNull(submittals.deletedAt),
      sentBackTo(principal.orgId),
      inArray(sent.state, ['returned', 'rejected']),
    );
    const access = submittalAccess(asActive(principal), projectId);
    // The trades this person may resubmit for, asked of the policy, so that the rows read are
    // theirs and another trade's never fill the window.
    const found = await tx
      .selectDistinct({
        disciplineCode: sent.disciplineCode,
        locationPath: locationNodes.path,
      })
      .from(submittals)
      .innerJoin(sent, eq(sent.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, sent.locationNodeId))
      .where(ownAndSentBack);
    const trades = new Set(
      found
        .filter((pair) => access.maySubmit({ ...pair, ownerOrgId: principal.orgId }))
        .map((pair) => pair.disciplineCode),
    );
    if (trades.size === 0) return [];
    const codes = [...trades].filter((code) => code !== null);
    const inTrade = or(
      codes.length === 0 ? undefined : inArray(sent.disciplineCode, codes),
      trades.has(null) ? isNull(sent.disciplineCode) : undefined,
    );
    // The date in force, which an extension moves.
    const dueOn = currentDue('resubmission', 'sent');
    const rows = await tx
      .select({
        id: sent.id,
        recordId: submittals.id,
        state: sent.state,
        createdAt: exactInstant(sent.updatedAt),
        dueOn: sql<string | null>`${dueOn}::text`,
        ownerOrgId: submittals.ownerOrgId,
        createdBy: submittals.createdBy,
        disciplineCode: sent.disciplineCode,
        locationPath: locationNodes.path,
      })
      .from(submittals)
      .innerJoin(sent, eq(sent.submittalId, submittals.id))
      .leftJoin(locationNodes, eq(locationNodes.id, sent.locationNodeId))
      .where(and(ownAndSentBack, inTrade, placedWithin(dueOn, sent.id, query)))
      .orderBy(sql`${dueOn} asc nulls last`, sent.id)
      .limit(query.limit);
    return rows.map((row) => ({
      id: row.id,
      projectId,
      recordType: SUBMITTAL_RECORD_TYPE,
      recordId: row.recordId,
      kind: row.state === 'rejected' ? 'resubmitRejected' : 'resubmitReturned',
      dueAt: row.dueOn === null ? null : dueInstant(row.dueOn),
      createdAt: row.createdAt,
      actionable: access.maySubmit({ ...row, id: row.recordId }),
    }));
  },
};
