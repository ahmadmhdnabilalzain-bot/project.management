import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';

/** Where a list of work items stands: due date first, those without one last, then by id. */
export interface WorkItemPosition {
  /** UTC with microseconds, as the database holds it; `null` for an item with no due date. */
  readonly dueAt: string | null;
  readonly id: string;
}

export interface OpenWorkItem extends WorkItemPosition {
  readonly projectId: string;
  readonly stepKey: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly createdAt: string;
}

export interface OpenWorkItemQuery {
  readonly userId: string;
  readonly recordTypes: readonly string[];
  readonly after?: WorkItemPosition | undefined;
  /** Only items due at or before this instant, which drops those without a due date. */
  readonly dueBy?: string | undefined;
  readonly limit: number;
}

const INSTANT = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;
function afterPosition({ dueAt, id }: WorkItemPosition) {
  return dueAt === null
    ? sql`and due_at is null and id > ${id}::uuid`
    : sql`and (due_at > ${dueAt}::timestamptz or due_at is null
               or (due_at = ${dueAt}::timestamptz and id > ${id}::uuid))`;
}

const COLUMNS = sql.raw(`id, project_id as "projectId", step_key as "stepKey",
  record_type as "recordType", record_id as "recordId",
  to_char(due_at at time zone 'UTC', ${INSTANT}) as "dueAt",
  to_char(created_at at time zone 'UTC', ${INSTANT}) as "createdAt"`);

const within = (query: Omit<OpenWorkItemQuery, 'userId'>) => sql`
  ${query.dueBy === undefined ? sql`` : sql`and due_at <= ${query.dueBy}::timestamptz`}
  ${query.after === undefined ? sql`` : afterPosition(query.after)}`;

/**
 * A person's open items on the project the transaction is bound to. Row security keeps them to the
 * organisation and, for commercial ones, to the parties of the contract; the person is named here.
 * It says only that a step waits: whether the record may still be opened is for its owner to say.
 */
export async function openWorkItems(
  tx: TenantTransaction,
  query: OpenWorkItemQuery,
): Promise<readonly OpenWorkItem[]> {
  if (query.recordTypes.length === 0) return [];
  const result = await tx.execute<OpenWorkItem & Record<string, unknown>>(sql`
    select ${COLUMNS}
      from work_item_all
     where owner_user_id = ${query.userId}::uuid and status = 'open'
       and record_type in ${query.recordTypes} ${within(query)}
     order by due_at asc nulls last, id asc
     limit ${query.limit}`);
  return result.rows;
}

/**
 * The open steps of the company the transaction acts for, whoever in it holds them: one row for
 * each step of a record. Row security keeps the items to that company, as above.
 */
export async function openCompanyWorkItems(
  tx: TenantTransaction,
  query: Omit<OpenWorkItemQuery, 'userId'>,
): Promise<readonly OpenWorkItem[]> {
  if (query.recordTypes.length === 0) return [];
  const result = await tx.execute<OpenWorkItem & Record<string, unknown>>(sql`
    select ${COLUMNS}
      from (select distinct on (record_type, record_id, step_key) *
              from work_item_all
             where status = 'open' and record_type in ${query.recordTypes}
             order by record_type, record_id, step_key, due_at asc nulls last, id asc) as steps
     where true ${within(query)}
     order by due_at asc nulls last, id asc
     limit ${query.limit}`);
  return result.rows;
}
