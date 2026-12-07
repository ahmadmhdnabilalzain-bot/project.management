import { sql } from 'drizzle-orm';
import type { GrantsFixture } from './grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from './sample-grt-table.js';

/** The SQLSTATE of the database error behind a rejection (Drizzle wraps the driver error as `cause`). */
export const sqlState = (code: string) => ({ cause: { code } });

export const grantSql = (record: string, org: string, role: string, type = SAMPLE_RECORD_TYPE) =>
  sql`select pm_grants.grant_record_access(${type}::text, ${record}::uuid, ${org}::uuid, ${role}::text) as changed`;
export const revokeSql = (record: string, org: string, type = SAMPLE_RECORD_TYPE) =>
  sql`select pm_grants.revoke_record_access(${type}::text, ${record}::uuid, ${org}::uuid) as changed`;

export const sorted = (rows: string[]): string[] => [...rows].sort();

/** Grant, revoke and read-back helpers bound to one fixture. */
export function grantHelpers(fixture: GrantsFixture) {
  return {
    async grantAs(caller: string, record: string, org: string, role: string) {
      return fixture.asParty(caller, async (tx) => {
        const result = await tx.execute<{ changed: boolean }>(grantSql(record, org, role));
        return result.rows[0]?.changed;
      });
    },
    async revokeAs(caller: string, record: string, org: string) {
      return fixture.asParty(caller, async (tx) => {
        const result = await tx.execute<{ changed: boolean }>(revokeSql(record, org));
        return result.rows[0]?.changed;
      });
    },
    /** `org:role` of every grant on `record`, sorted. */
    async grantRows(record: string): Promise<string[]> {
      const { rows } = await fixture.postgres.adminPool.query<{
        org_id: string;
        grant_role: string;
      }>(`select org_id, grant_role from record_party_grant where record_id = $1`, [record]);
      return rows.map((row) => `${row.org_id}:${row.grant_role}`).sort();
    },
  };
}
