/** Organisations that hold person keys in tests: every key row names one. */
import type pg from 'pg';

export const HOLDER_A = 'a0000000-0000-4000-8000-00000000000a';
export const HOLDER_B = 'b0000000-0000-4000-8000-00000000000b';

export async function insertHolder(
  admin: pg.Pool,
  tenantId: string,
  organisationId: string,
): Promise<void> {
  await admin.query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, '{main_contractor}')`,
    [organisationId, tenantId, `Holder ${organisationId.slice(-4)}`],
  );
}
