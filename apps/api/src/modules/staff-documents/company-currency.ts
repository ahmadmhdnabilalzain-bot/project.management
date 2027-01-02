/**
 * Which companies a holder still records papers for (RULINGS §14): its own, and for a main
 * contractor a record-only company that has not left. One rule for what the screens are told and
 * what the writes refuse, so a company that left a project is read-only on both.
 */
import { type SQL, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { CompanyActor } from './company-actor.js';
import { companyNotCurrent } from './staff-documents.errors.js';

/** True while `company` is current for the holder. Row security reads it in the holder's scope. */
export const isCurrentCompany = (holderOrgId: string, company: SQL): SQL => sql`(
  ${company} = ${holderOrgId}
  or (exists (
        select 1 from participants holder
          join participants company on company.tenant_id = holder.tenant_id
           and company.project_id = holder.project_id
         where holder.organisation_id = ${holderOrgId}
           and holder.party_type = 'main_contractor'
           and holder.status <> 'removed' and holder.deleted_at is null
           and company.organisation_id = ${company}
           and company.status <> 'removed' and company.deleted_at is null)
      and not exists (
        select 1 from participants p
         where p.organisation_id = ${company} and p.access_mode <> 'record_only'
           and p.status <> 'removed' and p.deleted_at is null)))`;

/** Refuses a write to what is kept about a company that is no longer current. */
export async function assertCompanyCurrent(
  tx: TenantTransaction,
  actor: CompanyActor,
  companyOrgId: string,
): Promise<void> {
  const company = sql`${companyOrgId}::uuid`;
  const { rows } = await tx.execute(
    sql`select ${isCurrentCompany(actor.orgId, company)} as current`,
  );
  if ((rows[0] as { current: boolean } | undefined)?.current !== true) throw companyNotCurrent();
}
