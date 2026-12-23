import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { SAMPLE_RECORD_TYPE } from './sample-grt-table.js';

// Mutation tests for the two definer functions (ADR-0005 Amendment 1 "Test obligations", ruling
// section 3). Each test removes one safeguard from the live function, shows that the behaviour the
// safeguard protects then breaks (so the isolation tests in record-grants.integration.test.ts
// would fail), and restores the original definition. A safeguard whose removal changes nothing
// would be dead code, or a test that proves nothing.

let fixture: GrantsFixture;

beforeAll(async () => {
  fixture = await startGrantsFixture();
});

afterAll(async () => {
  await fixture.stop();
});

const GRANT_FN = 'pm_grants.grant_record_access(text, uuid, uuid, text)';
const REVOKE_FN = 'pm_grants.revoke_record_access(text, uuid, uuid)';

/**
 * Replaces `from` with `to` in the live definition of `signature`, runs `fn`, and restores the
 * original. The replacement must change the text, so a refactor that renames the guarded line fails
 * here instead of silently turning the mutation into a no-op.
 */
async function withMutation<T>(
  signature: string,
  from: string | RegExp,
  to: string,
  fn: () => Promise<T>,
): Promise<T> {
  const admin = fixture.postgres.adminPool;
  const { rows } = await admin.query<{ definition: string }>(
    `select pg_get_functiondef($1::regprocedure) as definition`,
    [signature],
  );
  const original = rows[0]?.definition;
  if (original === undefined) {
    throw new Error(`${signature} does not exist`);
  }
  const found = typeof from === 'string' ? original.includes(from) : from.test(original);
  expect(found, `the mutation target "${String(from)}" is no longer in ${signature}`).toBe(true);
  await admin.query(original.replace(from, to));
  try {
    return await fn();
  } finally {
    await admin.query(original);
  }
}

const sqlState = (code: string) => ({ cause: { code } });
const grantSql = (record: string, org: string, role: string) =>
  sql`select pm_grants.grant_record_access(${SAMPLE_RECORD_TYPE}::text, ${record}::uuid, ${org}::uuid, ${role}::text)`;
const revokeSql = (record: string, org: string) =>
  sql`select pm_grants.revoke_record_access(${SAMPLE_RECORD_TYPE}::text, ${record}::uuid, ${org}::uuid)`;

describe('mutating grant_record_access', () => {
  it('without the authority check, a party with no grant could grant itself access', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const stranger = () =>
      fixture.asParty(IDS.client, (tx) => tx.execute(grantSql(record, IDS.client, 'reviewer')));

    await expect(stranger()).rejects.toMatchObject(sqlState('GR004'));
    await withMutation(
      GRANT_FN,
      'IF NOT v_found OR NOT (v_holds OR v_first_claim) THEN',
      'IF NOT v_found THEN',
      async () => {
        // The second check still refuses: a party that holds nothing does not control either.
        await expect(stranger()).rejects.toMatchObject(sqlState('GR005'));
      },
    );
    await withMutation(
      GRANT_FN,
      /IF NOT v_found OR NOT \(v_holds OR v_first_claim\)[\s\S]*?does not control the record' USING ERRCODE = 'GR005';\n\tEND IF;/,
      '',
      async () => {
        await expect(stranger()).resolves.toBeDefined();
        expect(await fixture.visibleNotes(IDS.client)).toContain(record);
      },
    );
    await fixture.postgres.adminPool.query(
      `delete from record_party_grant where record_id = $1 and org_id = $2`,
      [record, IDS.client],
    );
    await expect(stranger()).rejects.toMatchObject(sqlState('GR004'));
  });

  it('without the participant and login checks, a grant could name an organisation outside the project', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const outsider = () =>
      fixture.asParty(IDS.contractor, (tx) => tx.execute(grantSql(record, IDS.outsider, 'copy')));

    await expect(outsider()).rejects.toMatchObject(sqlState('GR006'));
    await withMutation(GRANT_FN, 'IF NOT v_participates THEN', 'IF false THEN', async () => {
      // The login check is a second, independent refusal.
      await expect(outsider()).rejects.toMatchObject(sqlState('GR012'));
      await withMutation(GRANT_FN, 'IF NOT v_has_login THEN', 'IF false THEN', async () => {
        await expect(outsider()).resolves.toBeDefined();
      });
    });
    await fixture.postgres.adminPool.query(
      `delete from record_party_grant where record_id = $1 and org_id = $2`,
      [record, IDS.outsider],
    );
  });

  it('without the login check, a record-only subcontractor could be granted', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const subcontractor = () =>
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(grantSql(record, IDS.subcontractor, 'copy')),
      );

    await expect(subcontractor()).rejects.toMatchObject(sqlState('GR012'));
    await withMutation(GRANT_FN, 'IF NOT v_has_login THEN', 'IF false THEN', async () => {
      await expect(subcontractor()).resolves.toBeDefined();
    });
    await fixture.postgres.adminPool.query(
      `delete from record_party_grant where record_id = $1 and org_id = $2`,
      [record, IDS.subcontractor],
    );
  });

  it('without the record check, a grant could be written for a record that does not exist', async () => {
    const missing = newId();
    const attempt = () =>
      fixture.asParty(IDS.contractor, (tx) =>
        tx.execute(grantSql(missing, IDS.contractor, 'originator')),
      );

    await expect(attempt()).rejects.toMatchObject(sqlState('GR004'));
    await withMutation(GRANT_FN, 'IF NOT v_found OR NOT', 'IF NOT', async () => {
      await expect(attempt()).resolves.toBeDefined();
    });
    await fixture.postgres.adminPool.query(`delete from record_party_grant where record_id = $1`, [
      missing,
    ]);
  });

  it('without the scope check, a transaction with no party reaches the table instead of being refused', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const noParty = () =>
      fixture.database.withScope({ tenantId: IDS.tenantA, projectId: IDS.projectA1 }, (tx) =>
        tx.execute(grantSql(record, IDS.consultant, 'copy')),
      );

    await expect(noParty()).rejects.toMatchObject(sqlState('GR001'));
    await withMutation(
      GRANT_FN,
      'IF v_tenant IS NULL OR v_project IS NULL OR v_caller IS NULL THEN',
      'IF false THEN',
      async () => {
        // Refused now only by an incidental NOT NULL, not by the scope check with its own error.
        await expect(noParty()).rejects.not.toMatchObject(sqlState('GR001'));
      },
    );
  });
});

describe('mutating revoke_record_access', () => {
  it('without the last-originator guard, a record could be left with no originator', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const revokeLast = () =>
      fixture.asParty(IDS.contractor, (tx) => tx.execute(revokeSql(record, IDS.contractor)));

    await expect(revokeLast()).rejects.toMatchObject(sqlState('GR008'));
    await withMutation(
      REVOKE_FN,
      "IF v_target_role = 'originator' AND NOT EXISTS (",
      'IF false AND NOT EXISTS (',
      async () => {
        await expect(revokeLast()).resolves.toBeDefined();
        const { rows } = await fixture.postgres.adminPool.query(
          `select 1 from record_party_grant where record_id = $1`,
          [record],
        );
        expect(rows).toEqual([]);
      },
    );
  });

  it('without the authority check, any party could remove another party from a record', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await fixture.asParty(IDS.contractor, (tx) =>
      tx.execute(grantSql(record, IDS.consultant, 'reviewer')),
    );
    const stranger = () =>
      fixture.asParty(IDS.client, (tx) => tx.execute(revokeSql(record, IDS.consultant)));

    await expect(stranger()).rejects.toMatchObject(sqlState('GR004'));
    await withMutation(
      REVOKE_FN,
      /IF NOT v_holds THEN[\s\S]*?does not control the record' USING ERRCODE = 'GR005';\n\tEND IF;/,
      '',
      async () => {
        await stranger();
        expect(await fixture.visibleNotes(IDS.consultant)).not.toContain(record);
      },
    );
  });
});

const HAND_OVER_FN = 'pm_grants.hand_over_records(uuid, uuid)';
const REQUIRE_HOST_FN = 'pm_grants.require_host()';

describe('mutating the hand-over', () => {
  // The sample type of these tests is not on the list of the schema.
  beforeAll(async () => {
    await fixture.postgres.adminPool.query(`create or replace function pm_grants.hand_over_types()
      returns text[] language sql immutable set search_path = pg_catalog, pg_temp
      as $$ select array['${SAMPLE_RECORD_TYPE}']::text[] $$`);
  });

  // Nobody of the fixture hosts, so every caller is one that is not the host.
  const move = (caller: string) =>
    fixture.asParty(caller, (tx) =>
      tx.execute(
        sql`select * from pm_grants.hand_over_records(${IDS.consultant}::uuid, ${IDS.contractor}::uuid)`,
      ),
    );

  it('without the host check, any party could take a company its records', async () => {
    const record = newId();
    await fixture.createNote(IDS.consultant, record);
    const status = (value: string) =>
      fixture.postgres.adminPool.query(
        `update participants set status = $1 where project_id = $2 and organisation_id = $3`,
        [value, IDS.projectA1, IDS.consultant],
      );
    await status('suspended');
    try {
      await expect(move(IDS.contractor)).rejects.toMatchObject(sqlState('GR019'));
      await withMutation(REQUIRE_HOST_FN, 'AND p.is_host ', '', async () => {
        await expect(move(IDS.contractor)).resolves.toBeDefined();
      });
    } finally {
      await status('active');
    }
  });

  it('without the suspension check, an active company could lose its records', async () => {
    const record = newId();
    await fixture.createNote(IDS.consultant, record);
    await withMutation(REQUIRE_HOST_FN, 'AND p.is_host ', '', async () => {
      await expect(move(IDS.contractor)).rejects.toMatchObject(sqlState('GR021'));
      await withMutation(
        HAND_OVER_FN,
        /IF EXISTS \([\s\S]*?USING ERRCODE = 'GR021';\n\tEND IF;/,
        '',
        async () => {
          await expect(move(IDS.contractor)).resolves.toBeDefined();
        },
      );
    });
  });
});
