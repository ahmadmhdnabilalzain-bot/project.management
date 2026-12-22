import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  RECORD_GRANT_REASONS,
  toRecordGrantError,
} from '../../src/platform/grants/record-grant.errors.js';
import { EITHER_MODE_TYPES } from '../../src/platform/database/schema/tenancy-enums.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers, grantSql, revokeSql, sqlState } from './grants-helpers.js';

// The refusals that keep the grant store safe: the isolation level the functions need, one answer for
// a missing and a hidden record (ADR-0005), and a caller that must itself still take part.

let fixture: GrantsFixture;
let helpers: ReturnType<typeof grantHelpers>;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  helpers = grantHelpers(fixture);
});

afterAll(async () => {
  await fixture.stop();
});

async function createNoteWithOriginators(): Promise<string> {
  const record = newId();
  await fixture.createNote(IDS.contractor, record);
  await helpers.grantAs(IDS.contractor, record, IDS.consultant, 'originator');
  return record;
}

const originators = async (record: string) =>
  (await helpers.grantRows(record)).filter((row) => row.endsWith(':originator'));

describe.each(['repeatable read', 'serializable'])('under %s (GR013)', (level) => {
  /** A pool whose connections start every transaction at `level`. */
  async function strictDatabase() {
    const admin = fixture.postgres.adminPool;
    await admin.query(`alter role pm_app set default_transaction_isolation = '${level}'`);
    const database = fixture.postgres.createAppDatabase(2);
    const as = (caller: string, query: ReturnType<typeof grantSql>) =>
      database.withScope(
        { tenantId: IDS.tenantA, projectId: IDS.projectA1, partyOrgId: caller },
        (tx) => tx.execute(query),
      );
    // Both connections are opened while the role default is set; it is reset for everyone else.
    await Promise.all(
      [IDS.contractor, IDS.consultant].map((caller) => as(caller, sql`select pg_sleep(0.05)`)),
    );
    await admin.query('alter role pm_app reset default_transaction_isolation');
    return as;
  }

  it('refuses grant and revoke', async () => {
    const record = await createNoteWithOriginators();
    const as = await strictDatabase();

    await expect(as(IDS.contractor, grantSql(record, IDS.client, 'copy'))).rejects.toMatchObject(
      sqlState('GR013'),
    );
    await expect(as(IDS.contractor, revokeSql(record, IDS.consultant))).rejects.toMatchObject(
      sqlState('GR013'),
    );
  });

  // At these levels both revokes would read the snapshot from before the lock, and both would pass.
  it('cannot be used to let two originators revoke each other', async () => {
    const record = await createNoteWithOriginators();
    const as = await strictDatabase();

    const outcomes = await Promise.allSettled([
      as(IDS.contractor, revokeSql(record, IDS.consultant)),
      as(IDS.consultant, revokeSql(record, IDS.contractor)),
    ]);

    expect(outcomes.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
    expect(await originators(record)).toHaveLength(2);
  });
});

describe('a record that is missing and one that is hidden answer the same', () => {
  /** Everything the database says back, `where` included: it names the line that raised. */
  async function answerTo(query: ReturnType<typeof grantSql>): Promise<unknown> {
    try {
      await fixture.asParty(IDS.client, (tx) => tx.execute(query));
    } catch (error) {
      const { code, message, detail, hint, where } = (error as { cause: Record<string, unknown> })
        .cause;
      const mapped = toRecordGrantError(error);
      return {
        database: { code, message, detail, hint, where },
        service: {
          reason: mapped?.reason,
          code: mapped?.code,
          status: mapped?.status,
          message: mapped?.message,
        },
      };
    }
    throw new Error('the call was not refused');
  }

  it.each<[string, (record: string) => ReturnType<typeof grantSql>]>([
    ['a grant to another party', (record) => grantSql(record, IDS.consultant, 'copy')],
    // The first originator claim must not reveal that the record exists and already has grants.
    ['an originator claim', (record) => grantSql(record, IDS.client, 'originator')],
    ['a revoke', (record) => revokeSql(record, IDS.contractor)],
  ])('for %s', async (_name, call) => {
    const hidden = await createNoteWithOriginators();

    const answer = await answerTo(call(hidden));

    expect(answer).toEqual(await answerTo(call(newId())));
    expect(answer).toMatchObject({
      database: { code: 'GR004' },
      service: { reason: RECORD_GRANT_REASONS.recordNotFound, code: 'NOT_FOUND', status: 404 },
    });
  });
});

describe('a caller that no longer takes part (GR014)', () => {
  /** An originator of `record` in a type that allows both login modes, so each state can be set. */
  async function originatorThen(change: string): Promise<{ org: string; record: string }> {
    const admin = fixture.postgres.adminPool;
    const [partyType] = EITHER_MODE_TYPES;
    const org = newId();
    await admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Party', $3::text[])`,
      [org, IDS.tenantA, [partyType]],
    );
    await admin.query(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status) values ($1, $2, $3, $4, 'active')`,
      [IDS.tenantA, IDS.projectA1, org, partyType],
    );
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await helpers.grantAs(IDS.contractor, record, org, 'originator');
    await admin.query(`update participants set ${change} where organisation_id = $1`, [org]);
    return { org, record };
  }

  // The last column: how many originators are left. Removal revokes the party's grants (P-GRTX).
  it.each([
    ['invited', `status = 'invited'`, 2],
    ['suspended', `status = 'suspended'`, 2],
    ['removed', `status = 'removed'`, 1],
    ['soft-deleted', `deleted_at = now()`, 1],
    ['record-only', `access_mode = 'record_only'`, 2],
  ])('refuses a %s originator both grant and revoke', async (_name, change, left) => {
    const { org, record } = await originatorThen(change);

    await expect(helpers.grantAs(org, record, IDS.consultant, 'copy')).rejects.toMatchObject(
      sqlState('GR014'),
    );
    await expect(helpers.revokeAs(org, record, IDS.contractor)).rejects.toMatchObject(
      sqlState('GR014'),
    );
    expect(await originators(record)).toHaveLength(left);
  });

  it('refuses an organisation with no participation before looking for the record', async () => {
    await expect(helpers.revokeAs(IDS.outsider, newId(), IDS.contractor)).rejects.toMatchObject(
      sqlState('GR014'),
    );
  });
});

describe('a grantee that no longer takes part (GR006)', () => {
  it.each([
    ['suspended', `status = 'suspended'`],
    ['soft-deleted', `deleted_at = now()`],
  ])('refuses a %s grantee', async (_name, change) => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    const admin = fixture.postgres.adminPool;
    const where = 'where organisation_id = $1 and project_id = $2';
    await admin.query(`update participants set ${change} ${where}`, [IDS.client, IDS.projectA1]);

    await expect(helpers.grantAs(IDS.contractor, record, IDS.client, 'copy')).rejects.toMatchObject(
      sqlState('GR006'),
    );

    await admin.query(`update participants set status = 'active', deleted_at = null ${where}`, [
      IDS.client,
      IDS.projectA1,
    ]);
  });
});
