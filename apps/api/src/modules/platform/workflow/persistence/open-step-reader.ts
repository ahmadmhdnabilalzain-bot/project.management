/**
 * The ball in court (ADR-0014 D7, design 02 §7.3): the records of a project that have an open
 * step, with who holds it. Read from the steps alone, never from work items, so it cannot widen
 * what a reader sees. Which of these people a reader is told is for the caller to decide.
 */
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../../../platform/database/tenant-transaction.js';
import { afterPosition, INSTANT, type OpenWorkItemQuery } from './work-item-reader.js';

export interface StepHolder {
  readonly organisationId: string;
  readonly userId: string;
}

export interface OpenRecordStep {
  /** The step that places the record in the order: the one due first. */
  readonly id: string;
  readonly projectId: string;
  readonly stepKey: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly dueAt: string | null;
  /** When the earliest of the open steps opened. */
  readonly createdAt: string;
  /** Everyone an open step of the record waits for; none while nobody is assigned. */
  readonly holders: readonly StepHolder[];
}

/**
 * One row for each record with an open step on the project the transaction is bound to. Row
 * security decides which steps are read; whether the record may be opened is for its owner to say.
 */
export async function openRecordSteps(
  tx: TenantTransaction,
  query: Omit<OpenWorkItemQuery, 'userId'>,
): Promise<readonly OpenRecordStep[]> {
  if (query.recordTypes.length === 0) return [];
  // Who holds a record is gathered for the page alone: unnesting the people of every open step
  // of the project for each page is what a long run of rows would pay for.
  const result = await tx.execute<OpenRecordStep & Record<string, unknown>>(sql`
    with open_steps as (
      select s.id, s.step_key, s.due_at, coalesce(s.opened_at, s.created_at) as since,
             s.candidates, i.project_id, i.record_type, i.record_id
        from workflow_step_all s
        join workflow_instance_all i
          on i.id = s.instance_id and i.instance_class = s.instance_class
       where s.status = 'open' and i.record_type in ${query.recordTypes}
    ), records as (
      select (array_agg(id order by due_at asc nulls last, id))[1] as id,
             (array_agg(step_key order by due_at asc nulls last, id))[1] as step_key,
             project_id, record_type, record_id, min(due_at) as due_at, min(since) as since
        from open_steps
       group by project_id, record_type, record_id
    ), page as (
      select * from records
       where true
         ${query.dueBy === undefined ? sql`` : sql`and due_at <= ${query.dueBy}::timestamptz`}
         ${query.after === undefined ? sql`` : afterPosition(query.after)}
       order by due_at asc nulls last, id asc
       limit ${query.limit}
    ), holders as (
      select project_id, record_type, record_id, jsonb_agg(distinct holder) as holders
        from page
        join open_steps using (project_id, record_type, record_id)
       cross join lateral jsonb_array_elements(candidates) holder
       group by project_id, record_type, record_id
    )
    select page.id, project_id as "projectId", step_key as "stepKey",
           record_type as "recordType", record_id as "recordId",
           coalesce(holders, '[]') as holders,
           to_char(due_at at time zone 'UTC', ${sql.raw(INSTANT)}) as "dueAt",
           to_char(since at time zone 'UTC', ${sql.raw(INSTANT)}) as "createdAt"
      from page
      left join holders using (project_id, record_type, record_id)
     order by due_at asc nulls last, page.id asc`);
  return result.rows;
}
