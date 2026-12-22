import type pg from 'pg';
import { allowMultipleTenants } from './apply-migrations.js';

/** The `installation` setting and the tenants rows, driven as the database owner (L-059). */
export const REFUSED = 'installation_single_tenant';
const INSERT = 'insert into tenants (name) values ($1)';

export function installationDriver(owner: () => pg.Pool) {
  const setAccepting = async (accepting: boolean): Promise<void> => {
    await owner().query('update installation set multiple_tenants_allowed = $1', [accepting]);
  };
  const addTenant = (name: string, client: pg.Pool | pg.PoolClient = owner()) =>
    client.query(INSERT, [name]);
  return {
    setAccepting,
    addTenant,
    /** The state a fresh production installation is in. */
    reset: async (): Promise<void> => {
      await owner().query('delete from tenants');
      await setAccepting(false);
    },
    /** Two tenants in a database that no longer says it takes a second one. */
    addTwoTenants: async (): Promise<void> => {
      await allowMultipleTenants(owner());
      await addTenant('A');
      await addTenant('B');
      await setAccepting(false);
    },
    tenantCount: async (): Promise<number> => {
      const { rows } = await owner().query<{ n: number }>('select count(*)::int as n from tenants');
      return rows[0]?.n ?? -1;
    },
  };
}
