import { sql, type SQL } from 'drizzle-orm';
import { tbtTopics } from './training.schema.js';
import type { TrainingCaller } from './training.shared.js';

/**
 * Which topics a company sees on a project: the shipped ones (no owner), its own, and, for a main
 * contractor, those of the companies that work for it. No record names which main contractor a
 * company works for, so that holds only where the project has exactly one.
 *
 * The table is tenant-wide, where row security carries the tenant only (R9), so this one condition
 * is the rule: every read of a topic goes through it.
 */
export const topicsSeenBy = (caller: TrainingCaller, projectId: string): SQL =>
  sql`(${tbtTopics.ownerOrgId} is null or ${tbtTopics.ownerOrgId} = ${caller.orgId} or exists (
    select 1 from participants author
    join participants main on main.tenant_id = author.tenant_id and main.project_id = author.project_id
    where author.project_id = ${projectId} and author.organisation_id = ${tbtTopics.ownerOrgId}
      and author.party_type <> 'main_contractor' and author.status = 'active' and author.deleted_at is null
      and main.organisation_id = ${caller.orgId} and main.party_type = 'main_contractor'
      and main.status = 'active' and main.deleted_at is null
      and not exists (
        select 1 from participants other
        where other.tenant_id = main.tenant_id and other.project_id = main.project_id
          and other.organisation_id <> main.organisation_id and other.party_type = 'main_contractor'
          and other.status = 'active' and other.deleted_at is null)))`;
