import { TABLE_FAMILIES } from './tables.js';

/**
 * The tick's queue across the three timer tables, read as `pm_timer`. A timer that never failed is
 * ordered by its fire time, a retried one by its retry time, and a parked one is left out. Each
 * branch walks one partial index and stops at the limit ($1), so no timer table is scanned. The
 * record types in $2 are left out before the limit, so a switched-off module never fills a batch.
 */
const branches = Object.values(TABLE_FAMILIES).flatMap(({ timer }) => [
  `(select t.id, t.tenant_id, t.project_id, t.party_org_id, t.participant_id,
           t.fire_at as due_at, t.fire_at, a.access_lost_at is not null as access_lost
      from ${timer} t
      join workflow_timer_attempt a
        on a.tenant_id = t.tenant_id and a.participant_id = t.participant_id and a.timer_id = t.id
     where t.status = 'pending' and t.fire_at <= now() and t.record_type <> all($2::text[])
       and a.next_attempt_at is null and a.parked_at is null
     order by t.fire_at
     limit $1)`,
  `(select t.id, t.tenant_id, t.project_id, t.party_org_id, t.participant_id,
           a.next_attempt_at as due_at, t.fire_at, a.access_lost_at is not null as access_lost
      from workflow_timer_attempt a
      join ${timer} t
        on t.id = a.timer_id and t.tenant_id = a.tenant_id and t.participant_id = a.participant_id
     where a.next_attempt_at is not null and a.next_attempt_at <= now() and a.parked_at is null
       and t.status = 'pending' and t.fire_at <= now() and t.record_type <> all($2::text[])
     order by a.next_attempt_at
     limit $1)`,
]);

export const DUE_TIMERS_SQL = `
  select id, tenant_id, project_id, party_org_id, participant_id, access_lost,
         extract(epoch from now() - due_at)::float8 as overdue_seconds
    from (${branches.join('\n  union all\n')}) due
   order by due_at, fire_at, id
   limit $1`;
