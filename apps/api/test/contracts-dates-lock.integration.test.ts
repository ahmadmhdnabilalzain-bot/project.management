/**
 * The ledger's trigger locks the employer's and the contractor's participant rows. A removal and a
 * new entry never pass each other: proven here with two connections.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { waitForLockWait } from './support/lock-wait.js';
import { startContractApp } from './support/contract-app.js';
import { PARTY, PROJECT, scopeOf, seedContract, TENANT } from './support/contract-fixtures.js';

let world: Awaited<ReturnType<typeof startContractApp>>;

beforeAll(async () => {
  world = await startContractApp();
  await world.setStage('construction');
}, 180_000);

afterAll(async () => {
  await world.stop();
});

const newMain = () =>
  seedContract(world.database, {
    kind: 'main',
    employer: PARTY.developer,
    contractor: PARTY.mainContractor,
  });

/** The first date, written as the employer, inside its own transaction. */
const insertFirst = (tx: TenantTransaction, contractId: string) =>
  tx.execute(sql`
    insert into contract_date_entries
      (tenant_id, project_id, contract_id, seq, kind, date_after, days_delta, reason,
       entered_by_participant_id)
    values (${TENANT}, ${PROJECT}, ${contractId}, 1, 'initial', '2027-06-30', 0, 'Direct',
            ${PARTY.developer})`);

const asEmployer = (work: (tx: TenantTransaction) => Promise<unknown>) =>
  world.database.withScope({ ...scopeOf(PARTY.developer), partyOrgId: PARTY.developer }, work);

const REMOVE = `update participants set status = 'removed' where id = $1`;

/** A second connection that stands for the removal, with triggers off and row locks on. */
async function remover() {
  const client = await world.postgres.adminPool.connect();
  await client.query('set session_replication_role = replica');
  return {
    client,
    async close(): Promise<void> {
      await client.query(`update participants set status = 'active' where id = $1`, [
        PARTY.mainContractor,
      ]);
      await client.query('set session_replication_role = origin');
      client.release();
    },
  };
}

describe('a removal at the same moment as a new entry', () => {
  it('waits while the entry is not committed', async () => {
    const id = await newMain();
    const removal = await remover();
    try {
      await asEmployer(async (tx) => {
        await insertFirst(tx, id);
        await removal.client.query(`begin; set local lock_timeout = '500ms'`);
        await expect(removal.client.query(REMOVE, [PARTY.mainContractor])).rejects.toMatchObject({
          code: '55P03',
        });
        await removal.client.query('rollback');
      });
    } finally {
      await removal.close();
    }
  });

  it('refuses the entry once the removal it waited for is committed', async () => {
    const id = await newMain();
    const removal = await remover();
    try {
      await removal.client.query('begin');
      await removal.client.query(REMOVE, [PARTY.mainContractor]);
      let settled = false;
      const entry = asEmployer((tx) => insertFirst(tx, id)).finally(() => {
        settled = true;
      });
      const refused = expect(entry).rejects.toMatchObject({ cause: { code: '23514' } });
      await waitForLockWait(world.postgres.adminPool, entry);
      expect(settled).toBe(false);
      await removal.client.query('commit');
      await refused;
    } finally {
      await removal.close();
    }
  });
});
