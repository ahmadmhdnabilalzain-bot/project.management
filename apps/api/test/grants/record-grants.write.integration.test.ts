import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markSystemWriter } from '../../src/platform/grants/system-writer.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers, sqlState } from './grants-helpers.js';
import { SAMPLE_TABLE } from './sample-grt-table.js';

// Who may write a GRT row (policies grt_writer_*): an organisation that takes part in the project as
// active, with a login, or a system job. Suspended reads and does not write.

const RLS_VIOLATION = sqlState('42501');

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

const admin = () => fixture.postgres.adminPool;
const table = sql.identifier(SAMPLE_TABLE);

const setStatus = (set: string) =>
  admin().query(`update participants set ${set} where organisation_id = $1 and project_id = $2`, [
    IDS.consultant,
    IDS.projectA1,
  ]);

/** Runs `run` while the consultant's participation on project A1 is changed, then restores it. */
async function whileConsultant(set: string, run: () => Promise<void>): Promise<void> {
  await setStatus(set);
  try {
    await run();
  } finally {
    await setStatus(`status = 'active', deleted_at = null`);
  }
}

/** A note of the contractor that the consultant holds a copy of, so that it can see the row. */
async function sharedNote(): Promise<string> {
  const record = newId();
  await fixture.createNote(IDS.contractor, record);
  await grantHelpers(fixture).grantAs(IDS.contractor, record, IDS.consultant, 'copy');
  return record;
}

const asConsultant = <T>(fn: (tx: TenantTransaction) => Promise<T>) =>
  fixture.asParty(IDS.consultant, fn);

const run = (statement: SQL) =>
  asConsultant(async (tx) => (await tx.execute(statement)).rowCount ?? 0);

const update = (record: string) => sql`update ${table} set title = 'changed' where id = ${record}`;
const remove = (record: string) => sql`delete from ${table} where id = ${record}`;

/**
 * Inserts a note and makes the consultant its originator, the way a module does. The contractor
 * originates it too: a sole originator cannot be removed from the project.
 */
async function create(): Promise<void> {
  const record = newId();
  await fixture.createNote(IDS.consultant, record);
  await grantHelpers(fixture).grantAs(IDS.consultant, record, IDS.contractor, 'originator');
}

const titleOf = async (record: string): Promise<string | undefined> =>
  (
    await admin().query<{ title: string }>(`select title from ${SAMPLE_TABLE} where id = $1`, [
      record,
    ])
  ).rows[0]?.title;

describe('an active participant', () => {
  it('inserts, updates and deletes', async () => {
    const record = await sharedNote();
    await expect(create()).resolves.toBeUndefined();
    await expect(run(update(record))).resolves.toBe(1);
    await expect(run(remove(record))).resolves.toBe(1);
  });
});

describe.each([
  ['suspended', `status = 'suspended'`],
  ['invited', `status = 'invited'`],
  ['removed', `status = 'removed'`],
  ['soft-deleted', `deleted_at = now()`],
])('a %s participant', (_name, set) => {
  it('cannot insert', async () => {
    await whileConsultant(set, async () => {
      await expect(create()).rejects.toMatchObject(RLS_VIOLATION);
    });
  });

  it('changes and deletes nothing', async () => {
    const record = await sharedNote();
    await whileConsultant(set, async () => {
      // A party that still reads the row is refused out loud; one that cannot see it matches no row.
      const changed = await run(update(record)).catch((error: unknown) => {
        expect(error).toMatchObject(RLS_VIOLATION);
        return 0;
      });
      expect(changed).toBe(0);
      await expect(run(remove(record))).resolves.toBe(0);
    });
    await expect(titleOf(record)).resolves.toBe('note');
  });
});

describe('a suspended participant', () => {
  it('is refused an update out loud and may still lock the row it reads', async () => {
    const record = await sharedNote();
    await whileConsultant(`status = 'suspended'`, async () => {
      await expect(run(update(record))).rejects.toMatchObject(RLS_VIOLATION);
      await expect(run(sql`select 1 from ${table} where id = ${record} for update`)).resolves.toBe(
        1,
      );
    });
  });
});

describe('moving a row out of sight', () => {
  it.each([
    ['id', sql`id = ${newId()}`],
    ['project_id', sql`project_id = ${IDS.projectA2}`],
    ['tenant_id', sql`tenant_id = ${IDS.tenantB}`],
  ])('is refused when %s changes', async (_column, assignment) => {
    const record = await sharedNote();
    await expect(
      run(sql`update ${table} set ${assignment} where id = ${record}`),
    ).rejects.toThrow();
    await expect(titleOf(record)).resolves.toBe('note');
  });
});

describe('a system job', () => {
  it('writes in the scope of a suspended party, and only in the transaction that says so', async () => {
    const record = await sharedNote();
    await whileConsultant(`status = 'suspended'`, async () => {
      await expect(
        asConsultant(async (tx) => {
          await markSystemWriter(tx, 'workflow_timer');
          return (await tx.execute(update(record))).rowCount;
        }),
      ).resolves.toBe(1);
      await expect(run(update(record))).rejects.toMatchObject(RLS_VIOLATION);
    });
  });

  it('sees no more than the party it runs for', async () => {
    const record = await sharedNote();
    await whileConsultant(`status = 'removed'`, async () => {
      await expect(
        asConsultant(async (tx) => {
          await markSystemWriter(tx, 'workflow_timer');
          return (await tx.execute(update(record))).rowCount;
        }),
      ).resolves.toBe(0);
    });
  });
});

describe('the definer roles', () => {
  it('are not bound by the write checks, on purpose: every check is TO pm_app only', async () => {
    const { rows } = await admin().query<{ roles: string }>(
      `select distinct roles::text as roles from pg_policies where policyname like 'grt_writer_%'`,
    );
    expect(rows).toEqual([{ roles: '{pm_app}' }]);
  });
});
